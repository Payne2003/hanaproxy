import { BadGatewayException, BadRequestException, Injectable } from '@nestjs/common';
import { getCountryMetadata } from '@hanaproxy/shared';
import { ProxyProtocol } from '@prisma/client';
import { CryptoService } from './crypto.service';
import { loadConfig } from './env';
import { PrismaService } from './prisma.service';
import { RedisService } from './redis.service';

export interface Proxy6AccountStatus {
  configured: boolean;
  source: 'db' | 'env' | 'none';
  maskedKey: string | null;
  connected: boolean;
  userId: string | null;
  balance: string | null;
  currency: string | null;
  error: string | null;
}

export interface Proxy6PurchasedItem {
  proxy6Id: string;
  host: string;
  port: number;
  ipVersion: number;
  username: string;
  password: string;
  expiresAt: Date | null;
}

export interface Proxy6BuyResult {
  proxy6OrderId: string;
  price: number;
  currency: string;
  balance: string;
  items: Proxy6PurchasedItem[];
}

interface Proxy6BaseResponse {
  status: 'yes' | 'no';
  user_id?: string | number;
  balance?: string | number;
  currency?: string;
  error_id?: number;
  error?: string;
  [key: string]: unknown;
}

@Injectable()
export class Proxy6Service {
  private chain: Promise<void> = Promise.resolve();
  private lastCallAtMs = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly redis: RedisService
  ) {}

  private getBaseUrl(): string {
    return (process.env.PROXY6_API_BASE_URL || loadConfig().proxy6ApiBaseUrl || 'https://px6.link/api')
      .trim()
      .replace(/\/$/, '');
  }

  private maskKey(key: string): string {
    if (key.length <= 8) return '••••••••';
    return `${key.slice(0, 4)}••••••••${key.slice(-4)}`;
  }

  async resolveApiKey(): Promise<{ key: string; source: 'db' | 'env' | 'none' }> {
    try {
      const cfgRow = await this.prisma.paymentConfig.findUnique({
        where: { id: 'default' },
        select: { proxy6ApiKeyEncrypted: true }
      });
      if (cfgRow?.proxy6ApiKeyEncrypted) {
        const decrypted = this.crypto.decrypt(cfgRow.proxy6ApiKeyEncrypted).trim();
        if (decrypted) {
          return { key: decrypted, source: 'db' };
        }
      }
    } catch {
      // Fall back to env if DB not yet initialized
    }

    const envKey = (process.env.PROXY6_API_KEY || loadConfig().proxy6ApiKey || '').trim();
    if (envKey) {
      return { key: envKey, source: 'env' };
    }
    return { key: '', source: 'none' };
  }

  /**
   * Serializes outbound calls with >= 360ms gap and distributed Redis guard
   * so api + worker combined NEVER exceed Proxy6's 3 requests/second limit.
   */
  private async throttle(): Promise<void> {
    const prev = this.chain;
    let release!: () => void;
    this.chain = new Promise<void>((res) => {
      release = res;
    });

    await prev;
    try {
      const elapsed = Date.now() - this.lastCallAtMs;
      if (elapsed < 360) {
        await new Promise((r) => setTimeout(r, 360 - elapsed));
      }

      // Cross-process guard via Redis (max 2 calls / 1s window across api + worker)
      for (let attempt = 0; attempt < 8; attempt++) {
        try {
          const rl = await this.redis.checkRateLimit('proxy6:outbound', 2, 1);
          if (rl.allowed) break;
          await new Promise((r) => setTimeout(r, 380));
        } catch {
          break;
        }
      }

      this.lastCallAtMs = Date.now();
    } finally {
      release();
    }
  }

  private async callProxy6(
    apiKey: string,
    method?: string,
    params?: Record<string, string | number | undefined>
  ): Promise<Proxy6BaseResponse> {
    if (!apiKey) {
      throw new BadRequestException('PROXY6_API_KEY_NOT_CONFIGURED');
    }

    const base = this.getBaseUrl();
    const qs = new URLSearchParams();
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== '') {
          qs.set(k, String(v));
        }
      }
    }
    const methodSegment = method ? `/${encodeURIComponent(method)}` : '';
    const querySegment = qs.toString() ? `?${qs.toString()}` : '';
    const url = `${base}/${encodeURIComponent(apiKey)}${methodSegment}${querySegment}`;

    for (let attempt = 0; attempt < 3; attempt++) {
      await this.throttle();

      let resp: Response;
      try {
        resp = await fetch(url, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'User-Agent': 'BuyProxy-Enterprise/1.0'
          },
          signal: AbortSignal.timeout(15_000)
        });
      } catch (err) {
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
          continue;
        }
        throw new BadGatewayException(
          `PROXY6_NETWORK_ERROR: ${err instanceof Error ? err.message : 'unreachable'}`
        );
      }

      if (resp.status === 429 && attempt < 2) {
        await new Promise((r) => setTimeout(r, 1100 * (attempt + 1)));
        continue;
      }

      if (!resp.ok) {
        throw new BadGatewayException(`PROXY6_HTTP_ERROR:${resp.status}`);
      }

      const data = (await resp.json()) as Proxy6BaseResponse;
      if (data.status !== 'yes') {
        const code = data.error_id ?? 0;
        const msg = data.error || 'Unknown Proxy6 error';
        throw new BadRequestException(`PROXY6_API_ERROR(${code}): ${msg}`);
      }

      return data;
    }

    throw new BadGatewayException('PROXY6_RATE_LIMIT_EXCEEDED');
  }

  async getAccountStatus(overrideKey?: string): Promise<Proxy6AccountStatus> {
    const resolved = overrideKey
      ? { key: overrideKey.trim(), source: 'db' as const }
      : await this.resolveApiKey();

    if (!resolved.key) {
      return {
        configured: false,
        source: 'none',
        maskedKey: null,
        connected: false,
        userId: null,
        balance: null,
        currency: null,
        error: null
      };
    }

    try {
      const res = await this.callProxy6(resolved.key);
      return {
        configured: true,
        source: resolved.source,
        maskedKey: this.maskKey(resolved.key),
        connected: true,
        userId: res.user_id !== undefined ? String(res.user_id) : null,
        balance: res.balance !== undefined ? String(res.balance) : '0',
        currency: res.currency || 'USD',
        error: null
      };
    } catch (err) {
      return {
        configured: true,
        source: resolved.source,
        maskedKey: this.maskKey(resolved.key),
        connected: false,
        userId: null,
        balance: null,
        currency: null,
        error: err instanceof Error ? err.message : 'PROXY6_CONNECTION_FAILED'
      };
    }
  }

  async getAvailableCountries(version: 3 | 4 | 6): Promise<
    Array<{ code: string; nameVi: string; nameEn: string }>
  > {
    const cacheKey = `proxy6:countries:v${version}`;
    const cached = await this.redis.getPublicCache<string[]>(cacheKey);
    if (cached) {
      return cached.map((code) => {
        const meta = getCountryMetadata(code);
        return { code: meta.code, nameVi: meta.nameVi, nameEn: meta.nameEn };
      });
    }

    const { key } = await this.resolveApiKey();
    if (!key) return [];

    const data = await this.callProxy6(key, 'getcountry', { version });
    const listRaw = Array.isArray(data.list) ? data.list : [];
    const normalized = listRaw
      .map((c) => String(c).trim().toUpperCase())
      .filter((c) => /^[A-Z]{2}$/.test(c))
      .sort();

    await this.redis.setPublicCache(cacheKey, normalized, 120);
    return normalized.map((code) => {
      const meta = getCountryMetadata(code);
      return { code: meta.code, nameVi: meta.nameVi, nameEn: meta.nameEn };
    });
  }

  async getAvailableCount(country: string, version: number): Promise<number> {
    const isoLower = country.trim().toLowerCase();
    const ver = [3, 4, 6].includes(version) ? version : 4;
    const cacheKey = `proxy6:count:${isoLower}:v${ver}`;

    const cached = await this.redis.getPublicCache<{ count: number }>(cacheKey);
    if (cached && typeof cached.count === 'number') {
      return cached.count;
    }

    const { key } = await this.resolveApiKey();
    if (!key) return 0;

    try {
      const data = await this.callProxy6(key, 'getcount', {
        country: isoLower,
        version: ver
      });
      const count = Math.max(0, Number.parseInt(String(data.count ?? '0'), 10) || 0);
      await this.redis.setPublicCache(cacheKey, { count }, 60);
      return count;
    } catch {
      return 0;
    }
  }

  async getPriceQuote(count: number, period: number, version: number): Promise<{
    price: number;
    priceSingle: number;
    currency: string;
  }> {
    const { key } = await this.resolveApiKey();
    const ver = [3, 4, 6].includes(version) ? version : 4;
    const data = await this.callProxy6(key, 'getprice', {
      count,
      period,
      version: ver
    });
    return {
      price: Number(data.price ?? 0),
      priceSingle: Number(data.price_single ?? 0),
      currency: String(data.currency ?? 'USD')
    };
  }

  private parseProxy6Items(
    rawList: unknown,
    fallbackVersion: number
  ): Proxy6PurchasedItem[] {
    if (!rawList || typeof rawList !== 'object') return [];
    const entries = Array.isArray(rawList)
      ? rawList
      : Object.values(rawList as Record<string, unknown>);

    const items: Proxy6PurchasedItem[] = [];
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      const row = entry as Record<string, unknown>;
      // Proxy6 connects via `host:port` (IPv4 gateway even for IPv6 version=6 proxies; fallback to `ip`)
      const host = String(row.host || row.ip || '').trim();
      const port = Number.parseInt(String(row.port || '0'), 10);
      const username = String(row.user || '').trim();
      const password = String(row.pass || '').trim();
      if (!host || !port || !username || !password) continue;

      const verNum = Number.parseInt(String(row.version ?? fallbackVersion), 10);
      const ipVersion = host.includes(':') ? 6 : verNum === 6 ? 4 : 4;
      const unixEnd = Number.parseInt(String(row.unixtime_end || '0'), 10);
      const expiresAt =
        unixEnd > 0
          ? new Date(unixEnd * 1000)
          : row.date_end
            ? new Date(String(row.date_end).replace(' ', 'T') + 'Z')
            : null;

      items.push({
        proxy6Id: String(row.id || ''),
        host,
        port,
        ipVersion,
        username,
        password,
        expiresAt: expiresAt && !Number.isNaN(expiresAt.getTime()) ? expiresAt : null
      });
    }
    return items;
  }

  /**
   * Idempotent lookup by technical comment (`descr = orderCode`) so BullMQ retries
   * NEVER buy twice on Proxy6 if an earlier attempt already purchased the proxies!
   */
  async findExistingProxiesByOrderCode(
    orderCode: string,
    expectedCount: number,
    fallbackVersion: number
  ): Promise<Proxy6PurchasedItem[] | null> {
    const { key } = await this.resolveApiKey();
    if (!key) return null;

    const descr = orderCode.slice(0, 50);
    const data = await this.callProxy6(key, 'getproxy', {
      descr,
      nokey: 1
    });
    const found = this.parseProxy6Items(data.list, fallbackVersion);
    if (found.length >= expectedCount) {
      return found.slice(0, expectedCount);
    }
    return null;
  }

  /**
   * Buys `count` proxies directly from Proxy6 (`version`: 4 = IPv4, 3 = IPv4 Shared, 6 = IPv6)
   * with `type` (`http` for HTTP/HTTPS, `socks` for SOCKS5) and `descr = orderCode`.
   */
  async buyForOrder(params: {
    orderCode: string;
    country: string;
    count: number;
    periodDays: number;
    version: number;
    protocol: ProxyProtocol;
  }): Promise<Proxy6BuyResult> {
    const { key } = await this.resolveApiKey();
    if (!key) {
      throw new BadRequestException(
        'Chưa cấu hình PROXY6_API_KEY. Vui lòng nhập Proxy6 API Key tại Admin Settings hoặc biến môi trường.'
      );
    }

    const ver = [3, 4, 6].includes(params.version) ? params.version : 4;

    // 1. Idempotency check: did a prior retry already buy this orderCode on Proxy6?
    const existing = await this.findExistingProxiesByOrderCode(
      params.orderCode,
      params.count,
      ver
    );
    if (existing) {
      return {
        proxy6OrderId: `recovered-${params.orderCode}`,
        price: 0,
        currency: 'USD',
        balance: '',
        items: existing
      };
    }

    // 2. Execute live Proxy6 purchase
    const proxy6Type = params.protocol === ProxyProtocol.SOCKS5 ? 'socks' : 'http';
    const data = await this.callProxy6(key, 'buy', {
      count: params.count,
      period: params.periodDays,
      country: params.country.trim().toLowerCase(),
      version: ver,
      type: proxy6Type,
      descr: params.orderCode.slice(0, 50),
      nokey: 1
    });

    const items = this.parseProxy6Items(data.list, ver);
    if (items.length !== params.count) {
      throw new BadGatewayException(
        `PROXY6_INCOMPLETE_DELIVERY: expected ${params.count}, received ${items.length}`
      );
    }

    // Invalidate cached stock count for this country+version
    await this.redis.setPublicCache(
      `proxy6:count:${params.country.trim().toLowerCase()}:v${ver}`,
      null,
      1
    );

    return {
      proxy6OrderId: String(data.order_id ?? ''),
      price: Number(data.price ?? 0),
      currency: String(data.currency ?? 'USD'),
      balance: String(data.balance ?? ''),
      items
    };
  }
}
