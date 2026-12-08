import { Country, OrderStatus, ProxyProtocol, ProxyStatus, ProxyType } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditService } from '../../common/audit.service';
import { CryptoService } from '../../common/crypto.service';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { StorageService } from '../../common/storage.service';
import { CustomerService } from '../../customer/customer.service';
import { PublicService } from '../../public/public.service';
import { QueueProcessors } from '../../queues/queue.processors';
import { QueueService } from '../../queues/queue.service';

// Minimal valid 1x1 PNG buffer for test QR configuration
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

describe('Atomic Inventory Allocation (100 concurrent buyers vs 10 US proxies)', () => {
  const prisma = new PrismaService();
  const redis = new RedisService();
  const crypto = new CryptoService();
  const storage = new StorageService();
  const audit = new AuditService(prisma);
  const queues = new QueueService();
  const publicService = new PublicService(prisma, redis, storage);
  const customerService = new CustomerService(
    prisma,
    crypto,
    redis,
    storage,
    audit,
    publicService,
    queues
  );
  const processors = new QueueProcessors(prisma, crypto, storage, redis, audit, queues);

  const testTag = `conc_${Date.now()}`;
  const createdUserIds: string[] = [];
  const createdOrderIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();

    // Ensure valid QR configured for test checkout
    const savedQr = await storage.saveValidatedImage('qr', TINY_PNG);
    await prisma.paymentConfig.upsert({
      where: { id: 'default' },
      update: {
        bankName: 'Vietcombank Test',
        bankAccountNumber: '0123456789',
        bankAccountHolder: 'HANAPROXY TEST',
        uploadedQrPath: savedQr.relativePath,
        uploadedQrMime: savedQr.mimeType
      },
      create: {
        id: 'default',
        bankName: 'Vietcombank Test',
        bankAccountNumber: '0123456789',
        bankAccountHolder: 'HANAPROXY TEST',
        uploadedQrPath: savedQr.relativePath,
        uploadedQrMime: savedQr.mimeType
      }
    });

    // Clear any existing AVAILABLE US SOCKS5 MOBILE proxies used for isolated test bucket
    await prisma.proxyItem.deleteMany({
      where: {
        country: Country.US,
        protocol: ProxyProtocol.SOCKS5,
        proxyType: ProxyType.MOBILE
      }
    });

    // Insert EXACTLY 10 proxies into isolated bucket (US / SOCKS5 / MOBILE)
    const proxies = Array.from({ length: 10 }).map((_, i) => ({
      country: Country.US,
      host: `198.51.100.${i + 10}`,
      port: 10800 + i,
      ipVersion: 4,
      usernameEncrypted: crypto.encrypt(`u_${testTag}_${i}`),
      passwordEncrypted: crypto.encrypt(`p_${testTag}_${i}`),
      credentialFingerprint: crypto.credentialFingerprint(
        `198.51.100.${i + 10}`,
        10800 + i,
        `u_${testTag}_${i}`,
        `p_${testTag}_${i}`
      ),
      protocol: ProxyProtocol.SOCKS5,
      proxyType: ProxyType.MOBILE,
      costPriceVnd: 20000,
      salePriceVnd: 50000,
      status: ProxyStatus.AVAILABLE
    }));
    await prisma.proxyItem.createMany({ data: proxies });

    // Create 100 test customers
    for (let i = 0; i < 100; i++) {
      const u = await prisma.user.create({
        data: {
          email: `${testTag}_buyer_${i}@example.test`,
          googleSub: `${testTag}_sub_${i}`,
          emailVerified: true,
          fullName: `Buyer ${i}`
        }
      });
      createdUserIds.push(u.id);
    }
  });

  afterAll(async () => {
    await prisma.proxyItem.deleteMany({
      where: {
        country: Country.US,
        protocol: ProxyProtocol.SOCKS5,
        proxyType: ProxyType.MOBILE
      }
    });
    if (createdOrderIds.length > 0) {
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await queues.onModuleDestroy();
    await redis.onModuleDestroy();
    await prisma.$disconnect();
  });

  it('allocates at most 10 proxies when 100 customers order simultaneously, with zero overselling', async () => {
    const results = await Promise.allSettled(
      createdUserIds.map((userId, idx) =>
        customerService.createOrder(
          userId,
          {
            country: Country.US,
            protocol: ProxyProtocol.SOCKS5,
            proxyType: ProxyType.MOBILE,
            quantity: 1,
            idempotencyKey: `${testTag}_idem_${idx}`
          },
          { ipAddress: '127.0.0.1' }
        )
      )
    );

    const succeeded = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected');

    for (const s of succeeded) {
      if (s.status === 'fulfilled') {
        createdOrderIds.push(s.value.id);
      }
    }

    expect(succeeded.length).toBe(10);
    expect(failed.length).toBe(90);

    const remainingAvailable = await prisma.proxyItem.count({
      where: {
        country: Country.US,
        protocol: ProxyProtocol.SOCKS5,
        proxyType: ProxyType.MOBILE,
        status: ProxyStatus.AVAILABLE
      }
    });
    const reservedCount = await prisma.proxyItem.count({
      where: {
        country: Country.US,
        protocol: ProxyProtocol.SOCKS5,
        proxyType: ProxyType.MOBILE,
        status: ProxyStatus.RESERVED
      }
    });

    expect(remainingAvailable).toBe(0);
    expect(reservedCount).toBe(10);

    // Verify idempotency: replaying a successful order's idempotencyKey returns the SAME order
    const firstSuccess = succeeded[0];
    if (firstSuccess.status === 'fulfilled') {
      const replay = await customerService.createOrder(
        firstSuccess.value.customerId,
        {
          country: Country.US,
          protocol: ProxyProtocol.SOCKS5,
          proxyType: ProxyType.MOBILE,
          quantity: 1,
          idempotencyKey: firstSuccess.value.idempotencyKey!
        },
        { ipAddress: '127.0.0.1' }
      );
      expect(replay.id).toBe(firstSuccess.value.id);

      // Verify reservation expiration returns proxy back to AVAILABLE
      await prisma.order.update({
        where: { id: firstSuccess.value.id },
        data: { reservationExpiresAt: new Date(Date.now() - 10_000) }
      });
      const expired = await processors.processReservationExpiration(firstSuccess.value.id);
      expect(expired).toBe(true);

      const orderAfter = await prisma.order.findUnique({ where: { id: firstSuccess.value.id } });
      expect(orderAfter?.status).toBe(OrderStatus.EXPIRED);

      const availableAfterExpire = await prisma.proxyItem.count({
        where: {
          country: Country.US,
          protocol: ProxyProtocol.SOCKS5,
          proxyType: ProxyType.MOBILE,
          status: ProxyStatus.AVAILABLE
        }
      });
      expect(availableAfterExpire).toBe(1);
    }
  });
});
