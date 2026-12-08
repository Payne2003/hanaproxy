import { BadRequestException, Injectable, InternalServerErrorException } from '@nestjs/common';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { loadConfig } from './env';

const ALLOWED_IMAGE_SIGNATURES: Array<{ mime: string; ext: string; check: (buf: Buffer) => boolean }> = [
  {
    mime: 'image/png',
    ext: '.png',
    check: (b) => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
  },
  {
    mime: 'image/jpeg',
    ext: '.jpg',
    check: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
  },
  {
    mime: 'image/webp',
    ext: '.webp',
    check: (b) =>
      b.length >= 12 &&
      b.subarray(0, 4).toString('ascii') === 'RIFF' &&
      b.subarray(8, 12).toString('ascii') === 'WEBP'
  }
];

const SUPABASE_PREFIX = 'supabase:';

@Injectable()
export class StorageService {
  private readonly baseDir: string;
  private readonly webPublicImagesDir: string;
  private readonly supabaseUrl: string;
  private readonly supabaseKey: string;
  private readonly supabaseBucket: string;

  constructor() {
    const cfg = loadConfig();
    this.baseDir = cfg.privateStorageDir;
    this.webPublicImagesDir = cfg.webPublicImagesDir;
    this.supabaseUrl = cfg.supabaseUrl;
    this.supabaseKey = cfg.supabaseServiceRoleKey;
    this.supabaseBucket = cfg.supabaseStorageBucket;
  }

  isSupabaseStorageEnabled(): boolean {
    return Boolean(this.supabaseUrl && this.supabaseKey && this.supabaseBucket);
  }

  private async ensureSubdir(sub: string): Promise<string> {
    const target = path.resolve(this.baseDir, sub);
    if (!target.startsWith(this.baseDir)) {
      throw new BadRequestException('INVALID_STORAGE_PATH');
    }
    await fsp.mkdir(target, { recursive: true, mode: 0o750 });
    return target;
  }

  resolveSafePath(relativePath: string): string {
    const resolved = path.resolve(this.baseDir, relativePath);
    if (!resolved.startsWith(this.baseDir)) {
      throw new BadRequestException('INVALID_STORAGE_PATH');
    }
    return resolved;
  }

  private assertSafeObjectKey(objectPath: string): string {
    const clean = objectPath.replace(/^\/+/, '').replace(/\\/g, '/');
    if (!clean || clean.includes('..')) {
      throw new BadRequestException('INVALID_STORAGE_PATH');
    }
    return clean;
  }

  private buildSupabaseHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      apikey: this.supabaseKey,
      'User-Agent': 'buyproxy-server/1.0',
      ...(extra ?? {})
    };
    // New Supabase opaque sb_secret_ keys must ONLY be sent via apikey header;
    // legacy JWT service_role keys also require Authorization: Bearer.
    if (!this.supabaseKey.startsWith('sb_secret_')) {
      headers.Authorization = `Bearer ${this.supabaseKey}`;
    }
    return headers;
  }

  private async uploadToSupabase(objectPath: string, body: Buffer, contentType: string): Promise<string> {
    const key = this.assertSafeObjectKey(objectPath);
    const url = `${this.supabaseUrl}/storage/v1/object/${encodeURIComponent(this.supabaseBucket)}/${key}`;
    const resp = await fetch(url, {
      method: 'PUT',
      headers: this.buildSupabaseHeaders({
        'Content-Type': contentType,
        'x-upsert': 'true'
      }),
      body: new Uint8Array(body)
    });

    if (!resp.ok) {
      const detail = await resp.text().catch(() => '');
      throw new InternalServerErrorException(
        `SUPABASE_STORAGE_UPLOAD_FAILED:${resp.status}:${detail.slice(0, 120)}`
      );
    }

    return `${SUPABASE_PREFIX}${key}`;
  }

  private async fetchFromSupabase(storedPath: string): Promise<Response> {
    const key = this.assertSafeObjectKey(storedPath.slice(SUPABASE_PREFIX.length));
    const url = `${this.supabaseUrl}/storage/v1/object/${encodeURIComponent(this.supabaseBucket)}/${key}`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: this.buildSupabaseHeaders()
    });
    if (!resp.ok) {
      throw new InternalServerErrorException(`SUPABASE_STORAGE_READ_FAILED:${resp.status}`);
    }
    return resp;
  }

  /**
   * Stores uploaded proxy TXT strictly outside any public web directory
   * (local private storage or Supabase Private Storage Bucket when configured).
   */
  async savePrivateTxt(buffer: Buffer, originalName: string): Promise<{ relativePath: string; sanitizedName: string }> {
    if (buffer.length === 0) {
      throw new BadRequestException('EMPTY_TXT_FILE');
    }
    if (buffer.length > 25 * 1024 * 1024) {
      throw new BadRequestException('TXT_FILE_TOO_LARGE');
    }
    if (buffer.includes(0x00)) {
      throw new BadRequestException('INVALID_TEXT_ENCODING');
    }

    const safeBase = path.basename(originalName).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
    const filename = `${Date.now()}_${crypto.randomBytes(8).toString('hex')}.txt`;
    const relKey = `imports/${filename}`;

    if (this.isSupabaseStorageEnabled()) {
      const stored = await this.uploadToSupabase(relKey, buffer, 'text/plain; charset=utf-8');
      return {
        relativePath: stored,
        sanitizedName: safeBase || 'proxies.txt'
      };
    }

    const dir = await this.ensureSubdir('imports');
    const fullPath = path.join(dir, filename);
    await fsp.writeFile(fullPath, buffer, { mode: 0o600 });
    return {
      relativePath: path.join('imports', filename),
      sanitizedName: safeBase || 'proxies.txt'
    };
  }

  /**
   * Validates image magic bytes and stores securely in private storage.
   */
  async saveValidatedImage(
    subdir: 'qr' | 'proofs',
    buffer: Buffer,
    maxBytes = 5 * 1024 * 1024
  ): Promise<{ relativePath: string; mimeType: string }> {
    if (buffer.length === 0 || buffer.length > maxBytes) {
      throw new BadRequestException('INVALID_IMAGE_SIZE');
    }
    const matched = ALLOWED_IMAGE_SIGNATURES.find((sig) => sig.check(buffer));
    if (!matched) {
      throw new BadRequestException('UNSUPPORTED_IMAGE_FORMAT');
    }

    const filename = `${Date.now()}_${crypto.randomBytes(8).toString('hex')}${matched.ext}`;
    const relKey = `${subdir}/${filename}`;

    if (this.isSupabaseStorageEnabled()) {
      const stored = await this.uploadToSupabase(relKey, buffer, matched.mime);
      return {
        relativePath: stored,
        mimeType: matched.mime
      };
    }

    const dir = await this.ensureSubdir(subdir);
    const fullPath = path.join(dir, filename);
    await fsp.writeFile(fullPath, buffer, { mode: 0o640 });
    return {
      relativePath: path.join(subdir, filename),
      mimeType: matched.mime
    };
  }

  async saveExportFile(content: string, prefix: string, ext: 'csv' | 'txt'): Promise<string> {
    const filename = `${prefix}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
    const relKey = `exports/${filename}`;
    const mime = ext === 'csv' ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8';

    if (this.isSupabaseStorageEnabled()) {
      return this.uploadToSupabase(relKey, Buffer.from(content, 'utf8'), mime);
    }

    const dir = await this.ensureSubdir('exports');
    const fullPath = path.join(dir, filename);
    await fsp.writeFile(fullPath, content, { encoding: 'utf8', mode: 0o600 });
    return path.join('exports', filename);
  }

  async readPrivateFile(storedPath: string): Promise<Buffer> {
    if (storedPath.startsWith(SUPABASE_PREFIX)) {
      const resp = await this.fetchFromSupabase(storedPath);
      const arr = await resp.arrayBuffer();
      return Buffer.from(arr);
    }
    const fullPath = this.resolveSafePath(storedPath);
    return fsp.readFile(fullPath);
  }

  async openPrivateReadStream(storedPath: string): Promise<Readable> {
    if (storedPath.startsWith(SUPABASE_PREFIX)) {
      const resp = await this.fetchFromSupabase(storedPath);
      if (resp.body) {
        return Readable.fromWeb(resp.body as unknown as WebReadableStream);
      }
      const arr = await resp.arrayBuffer();
      return Readable.from(Buffer.from(arr));
    }
    const fullPath = this.resolveSafePath(storedPath);
    return fs.createReadStream(fullPath, { encoding: 'utf8' });
  }

  /**
   * Resolves the real static bank QR image from Supabase Private Storage,
   * local uploaded private storage, or apps/web/public/images/payment-qr.png.
   * Returns null if NO real QR image exists (never generates a fake QR!).
   */
  resolveConfiguredQrFile(config: {
    uploadedQrPath: string | null;
    uploadedQrMime: string | null;
    paymentQrImage: string;
  }): { storedPath: string; mimeType: string; source: 'supabase' | 'uploaded' | 'static' } | null {
    if (config.uploadedQrPath) {
      if (config.uploadedQrPath.startsWith(SUPABASE_PREFIX)) {
        if (this.isSupabaseStorageEnabled()) {
          return {
            storedPath: config.uploadedQrPath,
            mimeType: config.uploadedQrMime || 'image/png',
            source: 'supabase'
          };
        }
      } else {
        try {
          const uploadedFull = this.resolveSafePath(config.uploadedQrPath);
          if (fs.existsSync(uploadedFull) && fs.statSync(uploadedFull).size > 0) {
            return {
              storedPath: uploadedFull,
              mimeType: config.uploadedQrMime || 'image/png',
              source: 'uploaded'
            };
          }
        } catch {
          // ignore invalid path
        }
      }
    }

    const staticCandidate = path.join(this.webPublicImagesDir, 'payment-qr.png');
    if (fs.existsSync(staticCandidate) && fs.statSync(staticCandidate).size > 0) {
      return {
        storedPath: staticCandidate,
        mimeType: 'image/png',
        source: 'static'
      };
    }

    return null;
  }
}
