import { BadRequestException, Injectable } from '@nestjs/common';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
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

@Injectable()
export class StorageService {
  private readonly baseDir: string;
  private readonly webPublicImagesDir: string;

  constructor() {
    const cfg = loadConfig();
    this.baseDir = cfg.privateStorageDir;
    this.webPublicImagesDir = cfg.webPublicImagesDir;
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

  /**
   * Stores uploaded proxy TXT strictly outside any public web directory.
   */
  async savePrivateTxt(buffer: Buffer, originalName: string): Promise<{ relativePath: string; sanitizedName: string }> {
    if (buffer.length === 0) {
      throw new BadRequestException('EMPTY_TXT_FILE');
    }
    if (buffer.length > 25 * 1024 * 1024) {
      throw new BadRequestException('TXT_FILE_TOO_LARGE');
    }
    // Reject binary files containing null bytes
    if (buffer.includes(0x00)) {
      throw new BadRequestException('INVALID_TEXT_ENCODING');
    }

    const dir = await this.ensureSubdir('imports');
    const safeBase = path.basename(originalName).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
    const filename = `${Date.now()}_${crypto.randomBytes(8).toString('hex')}.txt`;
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

    const dir = await this.ensureSubdir(subdir);
    const filename = `${Date.now()}_${crypto.randomBytes(8).toString('hex')}${matched.ext}`;
    const fullPath = path.join(dir, filename);
    await fsp.writeFile(fullPath, buffer, { mode: 0o640 });
    return {
      relativePath: path.join(subdir, filename),
      mimeType: matched.mime
    };
  }

  async saveExportFile(content: string, prefix: string, ext: 'csv' | 'txt'): Promise<string> {
    const dir = await this.ensureSubdir('exports');
    const filename = `${prefix}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
    const fullPath = path.join(dir, filename);
    await fsp.writeFile(fullPath, content, { encoding: 'utf8', mode: 0o600 });
    return path.join('exports', filename);
  }

  async readPrivateFile(relativePath: string): Promise<Buffer> {
    const fullPath = this.resolveSafePath(relativePath);
    return fsp.readFile(fullPath);
  }

  /**
   * Resolves the real static bank QR image from either admin-uploaded private path
   * or the default fixed repo path apps/web/public/images/payment-qr.png.
   * Returns null if NO real QR image exists (never generates a fake QR!).
   */
  resolveConfiguredQrFile(config: {
    uploadedQrPath: string | null;
    uploadedQrMime: string | null;
    paymentQrImage: string;
  }): { fullPath: string; mimeType: string; source: 'uploaded' | 'static' } | null {
    if (config.uploadedQrPath) {
      try {
        const uploadedFull = this.resolveSafePath(config.uploadedQrPath);
        if (fs.existsSync(uploadedFull) && fs.statSync(uploadedFull).size > 0) {
          return {
            fullPath: uploadedFull,
            mimeType: config.uploadedQrMime || 'image/png',
            source: 'uploaded'
          };
        }
      } catch {
        // ignore invalid path
      }
    }

    const staticCandidate = path.join(this.webPublicImagesDir, 'payment-qr.png');
    if (fs.existsSync(staticCandidate) && fs.statSync(staticCandidate).size > 0) {
      return {
        fullPath: staticCandidate,
        mimeType: 'image/png',
        source: 'static'
      };
    }

    return null;
  }
}
