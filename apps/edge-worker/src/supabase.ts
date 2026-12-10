import { toArrayBuffer } from './crypto';
import { EdgeEnv, HttpError } from './types';

const SUPABASE_PREFIX = 'supabase:';

const ALLOWED_IMAGE_SIGNATURES: Array<{
  mime: string;
  ext: string;
  check: (b: Uint8Array) => boolean;
}> = [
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
      b[0] === 0x52 &&
      b[1] === 0x49 &&
      b[2] === 0x46 &&
      b[3] === 0x46 &&
      b[8] === 0x57 &&
      b[9] === 0x45 &&
      b[10] === 0x42 &&
      b[11] === 0x50
  }
];

function randomHex(byteLength: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

const l1Cache = new Map<string, { value: unknown; expiresAt: number }>();
let bucketVerifiedInIsolate = false;

export function clearIsolateL1Cache(): void {
  l1Cache.clear();
}

export function formatPostgrestIn(values: string[]): string {
  const unique = Array.from(new Set(values.filter(Boolean)));
  const escaped = unique.map((v) => `"${v.replace(/"/g, '\\"')}"`);
  return `in.(${escaped.join(',')})`;
}

export class SupabaseEdgeClient {
  private readonly baseUrl: string;
  private readonly serviceKey: string;
  private readonly bucket: string;

  constructor(env: EdgeEnv) {
    this.baseUrl = (env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    this.serviceKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    this.bucket = (env.SUPABASE_STORAGE_BUCKET || 'hanaproxy-private').trim();
  }

  assertConfigured(): void {
    if (!this.baseUrl || !this.serviceKey) {
      throw new HttpError(
        503,
        'SUPABASE_NOT_CONFIGURED: Vui lòng cấu hình SUPABASE_URL và SUPABASE_SERVICE_ROLE_KEY trên Cloudflare Variables.'
      );
    }
  }

  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      apikey: this.serviceKey,
      'User-Agent': 'buyproxy-cloudflare-worker/1.0',
      ...(extra ?? {})
    };
    // Supabase opaque `sb_secret_...` keys authenticate strictly via `apikey`;
    // legacy JWT `service_role` keys also require `Authorization: Bearer <jwt>`.
    if (!this.serviceKey.startsWith('sb_secret_')) {
      headers.Authorization = `Bearer ${this.serviceKey}`;
    }
    return headers;
  }

  private translateDbError(status: number, bodyText: string): HttpError {
    let msg = bodyText;
    let code = '';
    try {
      const parsed = JSON.parse(bodyText) as { message?: string; code?: string; details?: string };
      msg = parsed.message || bodyText;
      code = parsed.code || '';
    } catch {
      // keep raw text
    }

    if (code === 'PGRST205' || code === 'PGRST202' || code === '42P01' || code === '42883') {
      return new HttpError(
        503,
        'DATABASE_SCHEMA_NOT_INITIALIZED: Chưa khởi tạo bảng trên Supabase. Hãy mở Supabase Dashboard -> SQL Editor và chạy file supabase/migrations/0001_buyproxy_cloudflare.sql.'
      );
    }
    if (msg.includes('IDEMPOTENCY_KEY_OWNERSHIP_MISMATCH')) {
      return new HttpError(403, 'IDEMPOTENCY_KEY_OWNERSHIP_MISMATCH');
    }
    if (msg.includes('PRODUCT_NOT_FOUND') || msg.includes('ORDER_NOT_FOUND')) {
      return new HttpError(404, msg);
    }
    if (msg.includes('ONLY_PENDING_ORDERS_CAN_BE_CANCELLED')) {
      return new HttpError(400, 'ONLY_PENDING_ORDERS_CAN_BE_CANCELLED');
    }
    if (
      msg.includes('INSUFFICIENT_INVENTORY') ||
      msg.includes('INSUFFICIENT_PROXY6_STOCK') ||
      msg.includes('CANNOT_CONFIRM_PAYMENT_IN_STATE') ||
      msg.includes('CANNOT_REJECT_PAYMENT_IN_STATE') ||
      code === '23505'
    ) {
      return new HttpError(409, msg);
    }

    return new HttpError(status >= 400 && status < 600 ? status : 500, msg || `SUPABASE_ERROR_${status}`);
  }

  async select<T = Record<string, unknown>>(
    table: string,
    query: Record<string, string | undefined> = {}
  ): Promise<T[]> {
    this.assertConfigured();
    const qs = new URLSearchParams();
    if (!query.select) qs.set('select', '*');
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined) qs.set(k, v);
    }
    const resp = await fetch(`${this.baseUrl}/rest/v1/${table}?${qs.toString()}`, {
      method: 'GET',
      headers: this.buildHeaders({ Accept: 'application/json' })
    });
    if (!resp.ok) {
      throw this.translateDbError(resp.status, await resp.text());
    }
    return (await resp.json()) as T[];
  }

  async selectOne<T = Record<string, unknown>>(
    table: string,
    query: Record<string, string | undefined>
  ): Promise<T | null> {
    const rows = await this.select<T>(table, { ...query, limit: '1' });
    return rows[0] ?? null;
  }

  async selectWithCount<T = Record<string, unknown>>(
    table: string,
    query: Record<string, string | undefined>
  ): Promise<{ total: number; rows: T[] }> {
    this.assertConfigured();
    const qs = new URLSearchParams();
    if (!query.select) qs.set('select', '*');
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined) qs.set(k, v);
    }
    const resp = await fetch(`${this.baseUrl}/rest/v1/${table}?${qs.toString()}`, {
      method: 'GET',
      headers: this.buildHeaders({
        Accept: 'application/json',
        Prefer: 'count=exact'
      })
    });
    if (!resp.ok) {
      throw this.translateDbError(resp.status, await resp.text());
    }
    const range = resp.headers.get('content-range') || '';
    const slashIdx = range.indexOf('/');
    const total = slashIdx !== -1 ? Number.parseInt(range.slice(slashIdx + 1), 10) || 0 : 0;
    const rows = (await resp.json()) as T[];
    return { total, rows };
  }

  async count(table: string, filters: Record<string, string | undefined> = {}): Promise<number> {
    this.assertConfigured();
    const qs = new URLSearchParams({ select: 'id' });
    for (const [k, v] of Object.entries(filters)) {
      if (v !== undefined) qs.set(k, v);
    }
    const resp = await fetch(`${this.baseUrl}/rest/v1/${table}?${qs.toString()}`, {
      method: 'HEAD',
      headers: this.buildHeaders({ Prefer: 'count=exact' })
    });
    if (!resp.ok) {
      throw this.translateDbError(resp.status, await resp.text());
    }
    const range = resp.headers.get('content-range') || '';
    const slashIdx = range.indexOf('/');
    return slashIdx !== -1 ? Number.parseInt(range.slice(slashIdx + 1), 10) || 0 : 0;
  }

  async insert<T = Record<string, unknown>>(
    table: string,
    payload: Record<string, unknown>,
    opts?: { onConflict?: string; ignoreDuplicates?: boolean }
  ): Promise<T> {
    this.assertConfigured();
    const qs = new URLSearchParams();
    if (opts?.onConflict) qs.set('on_conflict', opts.onConflict);
    const prefer = opts?.onConflict
      ? `return=representation,resolution=${opts.ignoreDuplicates ? 'ignore-duplicates' : 'merge-duplicates'}`
      : 'return=representation';
    const url = `${this.baseUrl}/rest/v1/${table}${qs.toString() ? `?${qs.toString()}` : ''}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: this.buildHeaders({
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Prefer: prefer
      }),
      body: JSON.stringify(payload)
    });
    if (!resp.ok) {
      throw this.translateDbError(resp.status, await resp.text());
    }
    const rows = (await resp.json()) as T[];
    return rows[0];
  }

  async insertMany(
    table: string,
    rows: Array<Record<string, unknown>>,
    opts?: { onConflict?: string; ignoreDuplicates?: boolean }
  ): Promise<number> {
    if (rows.length === 0) return 0;
    this.assertConfigured();
    const qs = new URLSearchParams();
    if (opts?.onConflict) qs.set('on_conflict', opts.onConflict);
    const prefer = opts?.ignoreDuplicates
      ? 'return=representation,resolution=ignore-duplicates'
      : 'return=representation';
    const url = `${this.baseUrl}/rest/v1/${table}${qs.toString() ? `?${qs.toString()}` : ''}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: this.buildHeaders({
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Prefer: prefer
      }),
      body: JSON.stringify(rows)
    });
    if (!resp.ok) {
      throw this.translateDbError(resp.status, await resp.text());
    }
    const inserted = (await resp.json()) as unknown[];
    return inserted.length;
  }

  async update<T = Record<string, unknown>>(
    table: string,
    filters: Record<string, string>,
    patch: Record<string, unknown>
  ): Promise<T[]> {
    this.assertConfigured();
    const qs = new URLSearchParams(filters);
    const resp = await fetch(`${this.baseUrl}/rest/v1/${table}?${qs.toString()}`, {
      method: 'PATCH',
      headers: this.buildHeaders({
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Prefer: 'return=representation'
      }),
      body: JSON.stringify(patch)
    });
    if (!resp.ok) {
      throw this.translateDbError(resp.status, await resp.text());
    }
    return (await resp.json()) as T[];
  }

  async delete(table: string, filters: Record<string, string>): Promise<number> {
    this.assertConfigured();
    const qs = new URLSearchParams(filters);
    const resp = await fetch(`${this.baseUrl}/rest/v1/${table}?${qs.toString()}`, {
      method: 'DELETE',
      headers: this.buildHeaders({
        Accept: 'application/json',
        Prefer: 'return=representation'
      })
    });
    if (!resp.ok) {
      throw this.translateDbError(resp.status, await resp.text());
    }
    const deleted = (await resp.json()) as unknown[];
    return deleted.length;
  }

  async rpc<T = unknown>(fnName: string, args: Record<string, unknown> = {}): Promise<T> {
    this.assertConfigured();
    const resp = await fetch(`${this.baseUrl}/rest/v1/rpc/${fnName}`, {
      method: 'POST',
      headers: this.buildHeaders({
        'Content-Type': 'application/json',
        Accept: 'application/json'
      }),
      body: JSON.stringify(args)
    });
    if (!resp.ok) {
      throw this.translateDbError(resp.status, await resp.text());
    }
    return (await resp.json()) as T;
  }

  // ===== EDGE CACHE & RATE LIMITING (ZERO REDIS) =====
  async getEdgeCache<T>(key: string): Promise<T | null> {
    const now = Date.now();
    const l1 = l1Cache.get(key);
    if (l1 && l1.expiresAt > now) {
      return l1.value as T;
    }
    try {
      const row = await this.selectOne<{ payload: T; expires_at: string }>('edge_cache', {
        cache_key: `eq.${key}`,
        expires_at: `gt.${new Date(now).toISOString()}`
      });
      if (!row || row.payload === null || row.payload === undefined) return null;
      const expMs = new Date(`${row.expires_at.replace(/Z?$/, 'Z')}`).getTime();
      l1Cache.set(key, { value: row.payload, expiresAt: Math.min(expMs, now + 5_000) });
      return row.payload;
    } catch {
      return null;
    }
  }

  async setEdgeCache(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    const now = Date.now();
    if (value === null || ttlSeconds <= 0) {
      l1Cache.delete(key);
      await this.delete('edge_cache', { cache_key: `eq.${key}` }).catch(() => 0);
      return;
    }
    const expiresAt = new Date(now + ttlSeconds * 1000).toISOString();
    l1Cache.set(key, { value, expiresAt: Math.min(now + ttlSeconds * 1000, now + 5_000) });
    await this.insert(
      'edge_cache',
      {
        cache_key: key,
        payload: value,
        expires_at: expiresAt,
        updated_at: new Date(now).toISOString()
      },
      { onConflict: 'cache_key' }
    ).catch(() => null);
  }

  async invalidatePublicCatalogCache(): Promise<void> {
    l1Cache.clear();
    await this.delete('edge_cache', { cache_key: 'like.catalog*' }).catch(() => 0);
    await this.delete('edge_cache', { cache_key: 'like.country:*' }).catch(() => 0);
  }

  async checkRateLimit(
    bucketKey: string,
    max: number,
    windowSec: number
  ): Promise<{ allowed: boolean; remaining: number; retryAfterSec: number }> {
    try {
      return await this.rpc<{ allowed: boolean; remaining: number; retryAfterSec: number }>(
        'bp_check_rate_limit',
        {
          p_bucket_key: bucketKey,
          p_max: max,
          p_window_sec: windowSec
        }
      );
    } catch {
      return { allowed: true, remaining: max, retryAfterSec: 0 };
    }
  }

  // ===== SUPABASE PRIVATE STORAGE =====
  private assertSafeObjectKey(objectPath: string): string {
    const clean = objectPath.replace(/^\/+/, '').replace(/\\/g, '/');
    if (!clean || clean.includes('..')) {
      throw new HttpError(400, 'INVALID_STORAGE_PATH');
    }
    return clean;
  }

  private async ensurePrivateBucket(): Promise<void> {
    if (bucketVerifiedInIsolate) return;
    try {
      const checkResp = await fetch(
        `${this.baseUrl}/storage/v1/bucket/${encodeURIComponent(this.bucket)}`,
        {
          method: 'GET',
          headers: this.buildHeaders()
        }
      );
      if (checkResp.ok) {
        bucketVerifiedInIsolate = true;
        return;
      }
      const createResp = await fetch(`${this.baseUrl}/storage/v1/bucket`, {
        method: 'POST',
        headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          id: this.bucket,
          name: this.bucket,
          public: false
        })
      });
      if (createResp.ok || createResp.status === 409) {
        bucketVerifiedInIsolate = true;
      }
    } catch {
      // Non-fatal; upload call will surface actionable error if storage fails
    }
  }

  private async uploadToSupabaseStorage(
    objectPath: string,
    bytes: Uint8Array,
    contentType: string
  ): Promise<string> {
    this.assertConfigured();
    await this.ensurePrivateBucket();
    const key = this.assertSafeObjectKey(objectPath);
    const url = `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${key}`;
    const resp = await fetch(url, {
      method: 'PUT',
      headers: this.buildHeaders({
        'Content-Type': contentType,
        'x-upsert': 'true'
      }),
      body: toArrayBuffer(bytes)
    });
    if (!resp.ok) {
      const detail = await resp.text().catch(() => '');
      throw new HttpError(500, `SUPABASE_STORAGE_UPLOAD_FAILED:${resp.status}:${detail.slice(0, 120)}`);
    }
    return `${SUPABASE_PREFIX}${key}`;
  }

  async readPrivateFile(storedPath: string): Promise<Uint8Array> {
    this.assertConfigured();
    const rawKey = storedPath.startsWith(SUPABASE_PREFIX)
      ? storedPath.slice(SUPABASE_PREFIX.length)
      : storedPath;
    const key = this.assertSafeObjectKey(rawKey);
    const url = `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${key}`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: this.buildHeaders()
    });
    if (!resp.ok) {
      throw new HttpError(404, `SUPABASE_STORAGE_READ_FAILED:${resp.status}`);
    }
    return new Uint8Array(await resp.arrayBuffer());
  }

  async savePrivateTxt(
    bytes: Uint8Array,
    originalName: string
  ): Promise<{ relativePath: string; sanitizedName: string }> {
    if (bytes.length === 0) throw new HttpError(400, 'EMPTY_TXT_FILE');
    if (bytes.length > 10 * 1024 * 1024) throw new HttpError(400, 'TXT_FILE_TOO_LARGE');
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] === 0x00) throw new HttpError(400, 'INVALID_TEXT_ENCODING');
    }
    const baseName = originalName.split(/[\\/]/).pop() || 'proxies.txt';
    const sanitizedName = baseName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'proxies.txt';
    const filename = `${Date.now()}_${randomHex(8)}.txt`;
    const stored = await this.uploadToSupabaseStorage(
      `imports/${filename}`,
      bytes,
      'text/plain; charset=utf-8'
    );
    return { relativePath: stored, sanitizedName };
  }

  async saveValidatedImage(
    subdir: 'qr' | 'proofs',
    bytes: Uint8Array,
    maxBytes = 5 * 1024 * 1024
  ): Promise<{ relativePath: string; mimeType: string }> {
    if (bytes.length === 0 || bytes.length > maxBytes) {
      throw new HttpError(400, 'INVALID_IMAGE_SIZE');
    }
    const matched = ALLOWED_IMAGE_SIGNATURES.find((sig) => sig.check(bytes));
    if (!matched) {
      throw new HttpError(400, 'UNSUPPORTED_IMAGE_FORMAT');
    }
    const filename = `${Date.now()}_${randomHex(8)}${matched.ext}`;
    const stored = await this.uploadToSupabaseStorage(`${subdir}/${filename}`, bytes, matched.mime);
    return { relativePath: stored, mimeType: matched.mime };
  }

  async saveExportFile(content: string, prefix: string, ext: 'csv' | 'txt'): Promise<string> {
    const filename = `${prefix}_${Date.now()}_${randomHex(6)}.${ext}`;
    const mime = ext === 'csv' ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8';
    return this.uploadToSupabaseStorage(
      `exports/${filename}`,
      new TextEncoder().encode(content),
      mime
    );
  }
}
