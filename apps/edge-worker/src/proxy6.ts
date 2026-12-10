import { getCountryMetadata } from '@hanaproxy/shared';
import { EdgeCryptoService } from './crypto';
import { SupabaseEdgeClient } from './supabase';
import { EdgeEnv, HttpError, ProxyProtocol } from './types';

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
  expiresAt: string | null;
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

let lastOutboundAtMs = 0;

export class EdgeProxy6Service {
  constructor(
    private readonly env: EdgeEnv,
    private readonly db: SupabaseEdgeClient,
    private readonly crypto: EdgeCryptoService
  ) {}

  private getBaseUrl(): string {
    return (this.env.PROXY6_API_BASE_URL || 'https://px6.link/api').trim().replace(/\/+$/, '');
  }

  private maskKey(key: string): string {
    if (key.length <= 8) return '••••••••';
    return `${key.slice(0, 4)}••••••••${key.slice(-4)}`;
  }

  async resolveApiKey(): Promise<{ key: string; source: 'db' | 'env' | 'none' }> {
    try {
      const cfg = await this.db.selectOne<{ proxy6_api_key_encrypted: string | null }>(
        'payment_configs',
        { id: 'eq.default', select: 'proxy6_api_key_encrypted' }
      );
      if (cfg?.proxy6_api_key_encrypted) {
        const decrypted = (await this.crypto.decrypt(cfg.proxy6_api_key_encrypted)).trim();
        if (decrypted) {
          return { key: decrypted, source: 'db' };
        }
      }
    } catch {
      // fallback to env
    }

    const envKey = (this.env.PROXY6_API_KEY || '').trim();
    if (envKey) {
      return { key: envKey, source: 'env' };
    }
    return { key: '', source: 'none' };
  }

  private async throttle(): Promise<void> {
    const elapsed = Date.now() - lastOutboundAtMs;
    if (elapsed < 360) {
      await new Promise((r) => setTimeout(r, 360 - elapsed));
    }
    for (let attempt = 0; attempt < 6; attempt++) {
      const rl = await this.db.checkRateLimit('proxy6:outbound', 2, 1);
      if (rl.allowed) break;
      await new Promise((r) => setTimeout(r, 380));
    }
    lastOutboundAtMs = Date.now();
  }

  private async callProxy6(
    apiKey: string,
    method?: string,
    params?: Record<string, string | number | undefined>
  ): Promise<Proxy6BaseResponse> {
    if (!apiKey) {
      throw new HttpError(400, 'PROXY6_API_KEY_NOT_CONFIGURED');
    }

    const qs = new URLSearchParams();
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== '') {
          qs.set(k, String(v));
        }
      }
    }
    const methodSeg = method ? `/${encodeURIComponent(method)}` : '';
    const querySeg = qs.toString() ? `?${qs.toString()}` : '';
    const url = `${this.getBaseUrl()}/${encodeURIComponent(apiKey)}${methodSeg}${querySeg}`;

    for (let attempt = 0; attempt < 3; attempt++) {
      await this.throttle();
      let resp: Response;
      try {
        resp = await fetch(url, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'User-Agent': 'BuyProxy-CloudflareEdge/1.0'
          }
        });
      } catch (err) {
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
          continue;
        }
        throw new HttpError(
          502,
          `PROXY6_NETWORK_ERROR: ${err instanceof Error ? err.message : 'unreachable'}`
        );
      }

      if (resp.status === 429 && attempt < 2) {
        await new Promise((r) => setTimeout(r, 1100 * (attempt + 1)));
        continue;
      }

      if (!resp.ok) {
        throw new HttpError(502, `PROXY6_HTTP_ERROR:${resp.status}`);
      }

      const data = (await resp.json()) as Proxy6BaseResponse;
      if (data.status !== 'yes') {
        const code = data.error_id ?? 0;
        const msg = data.error || 'Unknown Proxy6 error';
        throw new HttpError(400, `PROXY6_API_ERROR(${code}): ${msg}`);
      }
      return data;
    }

    throw new HttpError(502, 'PROXY6_RATE_LIMIT_EXCEEDED');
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

  async getAvailableCountries(
    version: 3 | 4 | 6
  ): Promise<Array<{ code: string; nameVi: string; nameEn: string }>> {
    const cacheKey = `proxy6:countries:v${version}`;
    const cached = await this.db.getEdgeCache<string[]>(cacheKey);
    if (cached) {
      return cached.map((c) => {
        const meta = getCountryMetadata(c);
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

    await this.db.setEdgeCache(cacheKey, normalized, 120);
    return normalized.map((c) => {
      const meta = getCountryMetadata(c);
      return { code: meta.code, nameVi: meta.nameVi, nameEn: meta.nameEn };
    });
  }

  async getAvailableCount(country: string, version: number): Promise<number> {
    const isoLower = country.trim().toLowerCase();
    const ver = [3, 4, 6].includes(version) ? version : 4;
    const cacheKey = `proxy6:count:${isoLower}:v${ver}`;

    const cached = await this.db.getEdgeCache<{ count: number }>(cacheKey);
    if (cached && typeof cached.count === 'number') {
      return cached.count;
    }

    const { key } = await this.resolveApiKey();
    if (!key) return 0;

    try {
      const data = await this.callProxy6(key, 'getcount', { country: isoLower, version: ver });
      const count = Math.max(0, Number.parseInt(String(data.count ?? '0'), 10) || 0);
      await this.db.setEdgeCache(cacheKey, { count }, 60);
      return count;
    } catch {
      return 0;
    }
  }

  async getPriceQuote(
    count: number,
    period: number,
    version: number
  ): Promise<{ price: number; priceSingle: number; currency: string }> {
    const { key } = await this.resolveApiKey();
    const ver = [3, 4, 6].includes(version) ? version : 4;
    const data = await this.callProxy6(key, 'getprice', { count, period, version: ver });
    return {
      price: Number(data.price ?? 0),
      priceSingle: Number(data.price_single ?? 0),
      currency: String(data.currency ?? 'USD')
    };
  }

  private parseProxy6Items(rawList: unknown): Proxy6PurchasedItem[] {
    if (!rawList || typeof rawList !== 'object') return [];
    const entries = Array.isArray(rawList)
      ? rawList
      : Object.values(rawList as Record<string, unknown>);

    const items: Proxy6PurchasedItem[] = [];
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      const row = entry as Record<string, unknown>;
      const host = String(row.host || row.ip || '').trim();
      const port = Number.parseInt(String(row.port || '0'), 10);
      const username = String(row.user || '').trim();
      const password = String(row.pass || '').trim();
      if (!host || !port || !username || !password) continue;

      const ipVersion = host.includes(':') ? 6 : 4;
      const unixEnd = Number.parseInt(String(row.unixtime_end || '0'), 10);
      const expDate =
        unixEnd > 0
          ? new Date(unixEnd * 1000)
          : row.date_end
            ? new Date(`${String(row.date_end).replace(' ', 'T')}Z`)
            : null;

      items.push({
        proxy6Id: String(row.id || ''),
        host,
        port,
        ipVersion,
        username,
        password,
        expiresAt: expDate && !Number.isNaN(expDate.getTime()) ? expDate.toISOString() : null
      });
    }
    return items;
  }

  async findExistingProxiesByOrderCode(
    orderCode: string,
    expectedCount: number
  ): Promise<Proxy6PurchasedItem[] | null> {
    const { key } = await this.resolveApiKey();
    if (!key) return null;
    const data = await this.callProxy6(key, 'getproxy', {
      descr: orderCode.slice(0, 50),
      nokey: 1
    });
    const found = this.parseProxy6Items(data.list);
    return found.length >= expectedCount ? found.slice(0, expectedCount) : null;
  }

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
      throw new HttpError(
        400,
        'Chưa cấu hình PROXY6_API_KEY. Vui lòng nhập Proxy6 API Key tại Admin Settings hoặc biến môi trường.'
      );
    }

    const ver = [3, 4, 6].includes(params.version) ? params.version : 4;
    const existing = await this.findExistingProxiesByOrderCode(params.orderCode, params.count);
    if (existing) {
      return {
        proxy6OrderId: `recovered-${params.orderCode}`,
        price: 0,
        currency: 'USD',
        balance: '',
        items: existing
      };
    }

    const proxy6Type = params.protocol === 'SOCKS5' ? 'socks' : 'http';
    const data = await this.callProxy6(key, 'buy', {
      count: params.count,
      period: params.periodDays,
      country: params.country.trim().toLowerCase(),
      version: ver,
      type: proxy6Type,
      descr: params.orderCode.slice(0, 50),
      nokey: 1
    });

    const items = this.parseProxy6Items(data.list);
    if (items.length !== params.count) {
      throw new HttpError(
        502,
        `PROXY6_INCOMPLETE_DELIVERY: expected ${params.count}, received ${items.length}`
      );
    }

    await this.db.setEdgeCache(
      `proxy6:count:${params.country.trim().toLowerCase()}:v${ver}`,
      null,
      0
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
