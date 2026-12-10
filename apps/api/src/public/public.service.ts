import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import {
  COUNTRY_CODES,
  getCountryMetadata,
  isValidCountryCode
} from '@hanaproxy/shared';
import { ProxyStatus } from '@prisma/client';
import fs from 'node:fs/promises';
import { loadConfig } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { Proxy6Service } from '../common/proxy6.service';
import { RedisService } from '../common/redis.service';
import { StorageService } from '../common/storage.service';

export interface PaymentConfigStatus {
  configured: boolean;
  qrFilePresent: boolean;
  bankDetailsPresent: boolean;
  bankName: string;
  bankAccountNumber: string;
  bankAccountHolder: string;
  paymentInstructions: string;
  qrImageUrl: string | null;
  reservationTtlMinutes: number;
}

@Injectable()
export class PublicService {
  private readonly cfg = loadConfig();
  private readonly l1Cache = new Map<string, { value: unknown; expiresAt: number }>();
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly storage: StorageService,
    @Optional() private readonly proxy6?: Proxy6Service
  ) {}

  private async getCachedPublic<T>(key: string, loader: () => Promise<T>, l1TtlMs = 2000, redisTtlSec = 10): Promise<T> {
    const now = Date.now();
    const l1 = this.l1Cache.get(key);
    if (l1 && l1.expiresAt > now) {
      return l1.value as T;
    }

    const pending = this.inFlight.get(key);
    if (pending) {
      return pending as Promise<T>;
    }

    const promise = (async () => {
      try {
        const redisHit = await this.redis.getPublicCache<T>(key);
        if (redisHit) {
          this.l1Cache.set(key, { value: redisHit, expiresAt: Date.now() + l1TtlMs });
          return redisHit;
        }
        const fresh = await loader();
        await this.redis.setPublicCache(key, fresh, redisTtlSec);
        this.l1Cache.set(key, { value: fresh, expiresAt: Date.now() + l1TtlMs });
        return fresh;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, promise);
    return promise;
  }

  async getOrCreatePaymentConfig() {
    let config = await this.prisma.paymentConfig.findUnique({ where: { id: 'default' } });
    if (!config) {
      config = await this.prisma.paymentConfig.create({
        data: {
          id: 'default',
          bankName: this.cfg.bankName,
          bankAccountNumber: this.cfg.bankAccountNumber,
          bankAccountHolder: this.cfg.bankAccountHolder,
          paymentQrImage: this.cfg.paymentQrImage,
          paymentInstructions: this.cfg.paymentInstructions,
          reservationTtlMinutes: this.cfg.reservationTtlMinutes
        }
      });
    }
    return config;
  }

  async getPaymentConfigStatus(): Promise<PaymentConfigStatus> {
    const config = await this.getOrCreatePaymentConfig();
    const qrFile = this.storage.resolveConfiguredQrFile(config);
    const bankDetailsPresent = Boolean(
      config.bankName.trim() && config.bankAccountNumber.trim() && config.bankAccountHolder.trim()
    );
    const qrFilePresent = Boolean(qrFile);
    const configured = qrFilePresent && bankDetailsPresent;

    return {
      configured,
      qrFilePresent,
      bankDetailsPresent,
      bankName: config.bankName,
      bankAccountNumber: config.bankAccountNumber,
      bankAccountHolder: config.bankAccountHolder,
      paymentInstructions: config.paymentInstructions,
      qrImageUrl: qrFilePresent ? '/api/payment-qr/current' : null,
      reservationTtlMinutes: config.reservationTtlMinutes
    };
  }

  async readCurrentQrImage(): Promise<{ buffer: Buffer; mimeType: string }> {
    const config = await this.getOrCreatePaymentConfig();
    const qrFile = this.storage.resolveConfiguredQrFile(config);
    if (!qrFile) {
      throw new NotFoundException('PAYMENT_QR_NOT_CONFIGURED');
    }
    const buffer =
      qrFile.source === 'supabase'
        ? await this.storage.readPrivateFile(qrFile.storedPath)
        : await fs.readFile(qrFile.storedPath);
    return { buffer, mimeType: qrFile.mimeType };
  }

  async getCatalog() {
    return this.getCachedPublic('catalog:v1', async () => {
      const now = new Date();
      const [products, stockGroups, paymentStatus] = await Promise.all([
        this.prisma.product.findMany({
          where: { isActive: true },
          orderBy: [{ country: 'asc' }, { salePriceVnd: 'asc' }]
        }),
        this.prisma.proxyItem.groupBy({
          by: ['country', 'protocol', 'proxyType'],
          where: {
            status: ProxyStatus.AVAILABLE,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }]
          },
          _count: { _all: true }
        }),
        this.getPaymentConfigStatus()
      ]);

      const stockMap = new Map<string, number>();
      const countryTotals = new Map<string, number>();
      for (const g of stockGroups) {
        const key = `${g.country}:${g.protocol}:${g.proxyType}`;
        stockMap.set(key, g._count._all);
        countryTotals.set(g.country, (countryTotals.get(g.country) ?? 0) + g._count._all);
      }

      // Resolve cached Proxy6 live counts for distinct (country, proxy6Version) pairs
      const proxy6Counts = new Map<string, number>();
      if (this.proxy6) {
        const uniquePairs = new Set<string>();
        for (const p of products) {
          if (p.proxy6Enabled) {
            uniquePairs.add(`${p.country}:${p.proxy6Version}`);
          }
        }
        for (const pair of uniquePairs) {
          const [c, vStr] = pair.split(':');
          const cnt = await this.proxy6.getAvailableCount(c, Number.parseInt(vStr, 10) || 4);
          proxy6Counts.set(pair, cnt);
        }
      }

      const enrichedProducts = products.map((p) => {
        const key = `${p.country}:${p.protocol}:${p.proxyType}`;
        const realStock = stockMap.get(key) ?? 0;
        const p6Stock = p.proxy6Enabled
          ? (proxy6Counts.get(`${p.country}:${p.proxy6Version}`) ?? 0)
          : 0;
        const extraStock = p.proxy6Enabled ? p6Stock : (p.manualStockCapacity ?? 0);
        countryTotals.set(p.country, (countryTotals.get(p.country) ?? 0) + extraStock);
        return {
          id: p.id,
          country: p.country,
          name: p.name,
          slug: p.slug,
          protocol: p.protocol,
          proxyType: p.proxyType,
          proxy6Enabled: p.proxy6Enabled,
          proxy6Version: p.proxy6Version,
          durationDays: p.durationDays,
          salePriceVnd: p.salePriceVnd,
          description: p.description,
          features: p.features,
          availableStock: realStock + extraStock
        };
      });

      const activeCountrySet = new Set<string>(COUNTRY_CODES);
      for (const p of enrichedProducts) {
        activeCountrySet.add(p.country.toUpperCase());
      }
      for (const c of countryTotals.keys()) {
        activeCountrySet.add(c.toUpperCase());
      }

      const countries = Array.from(activeCountrySet).map((code) => {
        const meta = getCountryMetadata(code);
        const countryProducts = enrichedProducts.filter((p) => p.country === code);
        const minPriceVnd =
          countryProducts.length > 0
            ? Math.min(...countryProducts.map((p) => p.salePriceVnd))
            : null;
        return {
          ...meta,
          availableStock: countryTotals.get(code) ?? 0,
          minPriceVnd,
          productCount: countryProducts.length
        };
      });

      return {
        countries,
        products: enrichedProducts,
        checkoutEnabled: paymentStatus.configured,
        updatedAt: new Date().toISOString()
      };
    });
  }

  async getCountryDetail(rawCode: string) {
    const upper = rawCode.trim().toUpperCase();
    if (!isValidCountryCode(upper)) {
      throw new NotFoundException('COUNTRY_NOT_FOUND');
    }

    return this.getCachedPublic(`country:${upper}:v1`, async () => {
      const now = new Date();
      const [products, stockGroups, paymentStatus] = await Promise.all([
        this.prisma.product.findMany({
          where: { country: upper, isActive: true },
          orderBy: { salePriceVnd: 'asc' }
        }),
        this.prisma.proxyItem.groupBy({
          by: ['protocol', 'proxyType'],
          where: {
            country: upper,
            status: ProxyStatus.AVAILABLE,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }]
          },
          _count: { _all: true }
        }),
        this.getPaymentConfigStatus()
      ]);

      if (products.length === 0 && stockGroups.length === 0 && !(COUNTRY_CODES as readonly string[]).includes(upper)) {
        throw new NotFoundException('COUNTRY_NOT_FOUND');
      }

      const stockMap = new Map<string, number>();
      let totalStock = 0;
      for (const g of stockGroups) {
        stockMap.set(`${g.protocol}:${g.proxyType}`, g._count._all);
        totalStock += g._count._all;
      }

      const proxy6Counts = new Map<number, number>();
      if (this.proxy6) {
        const versions = new Set<number>();
        for (const p of products) {
          if (p.proxy6Enabled) versions.add(p.proxy6Version);
        }
        for (const v of versions) {
          proxy6Counts.set(v, await this.proxy6.getAvailableCount(upper, v));
        }
      }

      const enrichedProducts = products.map((p) => {
        const realStock = stockMap.get(`${p.protocol}:${p.proxyType}`) ?? 0;
        const extraStock = p.proxy6Enabled
          ? (proxy6Counts.get(p.proxy6Version) ?? 0)
          : (p.manualStockCapacity ?? 0);
        totalStock += extraStock;
        return {
          id: p.id,
          country: p.country,
          name: p.name,
          slug: p.slug,
          protocol: p.protocol,
          proxyType: p.proxyType,
          proxy6Enabled: p.proxy6Enabled,
          proxy6Version: p.proxy6Version,
          durationDays: p.durationDays,
          salePriceVnd: p.salePriceVnd,
          description: p.description,
          features: p.features,
          availableStock: realStock + extraStock
        };
      });

      return {
        country: {
          ...getCountryMetadata(upper),
          availableStock: totalStock
        },
        products: enrichedProducts,
        checkoutEnabled: paymentStatus.configured
      };
    });
  }

  async submitContactMessage(input: {
    fullName: string;
    email: string;
    subject: string;
    message: string;
  }) {
    if (!input.fullName.trim() || !input.email.trim() || !input.subject.trim() || !input.message.trim()) {
      throw new BadRequestException('MISSING_CONTACT_FIELDS');
    }
    const ticket = await this.prisma.supportTicket.create({
      data: {
        email: input.email.trim().toLowerCase(),
        fullName: input.fullName.trim().slice(0, 120),
        subject: input.subject.trim().slice(0, 200),
        category: 'CONTACT',
        messages: {
          create: {
            senderRole: 'GUEST',
            body: input.message.trim().slice(0, 4000)
          }
        }
      },
      select: {
        id: true,
        subject: true,
        status: true,
        createdAt: true
      }
    });
    return ticket;
  }

  async checkReadiness() {
    let dbOk = false;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      dbOk = true;
    } catch {
      dbOk = false;
    }
    const redisOk = await this.redis.ping();
    return {
      status: dbOk && redisOk ? 'ok' : 'degraded',
      database: dbOk ? 'up' : 'down',
      redis: redisOk ? 'up' : 'down',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString()
    };
  }
}
