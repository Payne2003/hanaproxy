import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { loadConfig } from './env';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAtSeconds: number;
}

@Injectable()
export class RedisService implements OnModuleDestroy {
  public readonly client: Redis;

  constructor() {
    const cfg = loadConfig();
    this.client = new Redis(cfg.redisUrl, {
      family: 0,
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      lazyConnect: false
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit();
  }

  async ping(): Promise<boolean> {
    try {
      const res = await this.client.ping();
      return res === 'PONG';
    } catch {
      return false;
    }
  }

  /**
   * Fixed-window atomic counter rate limiter backed by Redis.
   */
  async checkRateLimit(
    key: string,
    maxRequests: number,
    windowSeconds: number
  ): Promise<RateLimitResult> {
    const namespaced = `rl:${key}`;
    const count = await this.client.incr(namespaced);
    if (count === 1) {
      await this.client.expire(namespaced, windowSeconds);
    }
    const ttl = Math.max(1, await this.client.ttl(namespaced));
    return {
      allowed: count <= maxRequests,
      remaining: Math.max(0, maxRequests - count),
      resetAtSeconds: Math.floor(Date.now() / 1000) + ttl
    };
  }

  /**
   * Non-PII public catalog cache helper.
   * NEVER use this for customer credentials, sessions, or private user data.
   */
  async getPublicCache<T>(key: string): Promise<T | null> {
    const raw = await this.client.get(`pubcache:${key}`);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async setPublicCache(key: string, value: unknown, ttlSeconds = 15): Promise<void> {
    await this.client.set(`pubcache:${key}`, JSON.stringify(value), 'EX', ttlSeconds);
  }

  async invalidatePublicCatalogCache(): Promise<void> {
    const keys = await this.client.keys('pubcache:*');
    if (keys.length > 0) {
      await this.client.del(...keys);
    }
  }
}
