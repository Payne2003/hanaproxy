import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Country, OrderStatus, ProxyProtocol, ProxyType, UserRole } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../../bootstrap';
import { AuditService } from '../../common/audit.service';
import { CryptoService } from '../../common/crypto.service';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { StorageService } from '../../common/storage.service';
import { QueueProcessors } from '../../queues/queue.processors';
import { QueueService } from '../../queues/queue.service';

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

function extractCookies(setCookies: string | string[] | undefined): string {
  if (!setCookies) return '';
  const list = Array.isArray(setCookies) ? setCookies : [setCookies];
  return list.map((c) => c.split(';')[0]).join('; ');
}

describe('E2E Full HanaProxy Business Lifecycle', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaService;
  let crypto: CryptoService;
  let storage: StorageService;
  let processors: QueueProcessors;

  const tag = `e2e_${Date.now()}`;
  const testSecret = process.env.TEST_AUTH_SECRET || 'hanaproxy_test_secret_local';

  let adminUserId = '';
  let adminCookie = '';
  let adminCsrf = '';
  let adminMfaSecret = '';
  let customerCookie = '';
  let customerCsrf = '';
  let batchId = '';
  let orderId = '';
  let manualProductId = '';
  const manualOrderIds: string[] = [];

  beforeAll(async () => {
    process.env.TEST_AUTH_SECRET = testSecret;
    app = await createApiApp();
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    prisma = app.get(PrismaService);
    crypto = app.get(CryptoService);
    storage = app.get(StorageService);
    const redis = app.get(RedisService);
    const audit = app.get(AuditService);
    const queues = app.get(QueueService);
    processors = new QueueProcessors(prisma, crypto, storage, redis, audit, queues);

    // Setup Admin with MFA
    const admRes = await app.inject({
      method: 'POST',
      url: '/api/auth/test-session',
      headers: { 'x-test-auth-secret': testSecret },
      payload: { email: `${tag}_admin@example.test`, fullName: 'E2E Admin', role: UserRole.SUPER_ADMIN }
    });
    adminUserId = admRes.json().user.id;
    adminCookie = extractCookies(admRes.headers['set-cookie']);
    adminCsrf = admRes.json().csrfToken;

    const mfaSetup = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/setup',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf }
    });
    adminMfaSecret = mfaSetup.json().secret;

    await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/verify',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: { code: crypto.generateTotpCode(adminMfaSecret) }
    });

    // Setup Customer
    const cusRes = await app.inject({
      method: 'POST',
      url: '/api/auth/test-session',
      headers: { 'x-test-auth-secret': testSecret },
      payload: { email: `${tag}_customer@example.test`, fullName: 'E2E Customer', role: UserRole.CUSTOMER }
    });
    customerCookie = extractCookies(cusRes.headers['set-cookie']);
    customerCsrf = cusRes.json().csrfToken;

    // Configure real static QR image & bank details
    const savedQr = await storage.saveValidatedImage('qr', TINY_PNG);
    await prisma.paymentConfig.upsert({
      where: { id: 'default' },
      update: {
        bankName: 'MB Bank',
        bankAccountNumber: '999988887777',
        bankAccountHolder: 'HANAPROXY ENTERPRISE',
        uploadedQrPath: savedQr.relativePath,
        uploadedQrMime: savedQr.mimeType
      },
      create: {
        id: 'default',
        bankName: 'MB Bank',
        bankAccountNumber: '999988887777',
        bankAccountHolder: 'HANAPROXY ENTERPRISE',
        uploadedQrPath: savedQr.relativePath,
        uploadedQrMime: savedQr.mimeType
      }
    });
  });

  afterAll(async () => {
    if (batchId) {
      await prisma.proxyItem.deleteMany({ where: { importBatchId: batchId } });
      await prisma.importBatch.deleteMany({ where: { id: batchId } });
    }
    if (manualOrderIds.length > 0) {
      await prisma.proxyItem.deleteMany({ where: { reservedOrderId: { in: manualOrderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: manualOrderIds } } });
    }
    if (manualProductId) {
      await prisma.product.deleteMany({ where: { id: manualProductId } });
    }
    if (orderId) {
      await prisma.order.deleteMany({ where: { id: orderId } });
    }
    await prisma.user.deleteMany({
      where: { email: { in: [`${tag}_admin@example.test`, `${tag}_customer@example.test`] } }
    });
    await app.close();
  });

  it('executes complete flow: TXT Import -> Customer Order -> QR Payment Report -> Manual Confirm -> Atomic Delivery -> Customer Export', async () => {
    // 1. Admin previews and imports TXT (including IPv4, IPv6, duplicate, and invalid line)
    const txtContent = [
      `203.0.113.10:8080:jp_${tag}_1:Pass!111`,
      `[2001:db8::${tag.slice(-4)}]:8080:jp_${tag}_2:Pass!222`,
      `203.0.113.10:8080:jp_${tag}_1:Pass!111`, // duplicate
      `invalid_line_without_port` // invalid
    ].join('\n');

    const previewRes = await app.inject({
      method: 'POST',
      url: '/api/admin/imports/preview',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: { content: txtContent }
    });
    expect(previewRes.statusCode).toBe(201);
    expect(previewRes.json().validLines).toBe(3);
    expect(previewRes.json().duplicateInFile).toBe(1);
    expect(previewRes.json().invalidLines).toBe(1);

    const importRes = await app.inject({
      method: 'POST',
      url: '/api/admin/imports',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: {
        content: txtContent,
        fileName: 'jp-proxies.txt',
        country: Country.JP,
        protocol: ProxyProtocol.HTTPS,
        proxyType: ProxyType.ISP,
        costPriceVnd: 25000,
        salePriceVnd: 60000
      }
    });
    expect(importRes.statusCode).toBe(201);
    batchId = importRes.json().id;

    // Process import job (worker logic)
    await processors.processInventoryImport(batchId);
    const batchCheck = await app.inject({
      method: 'GET',
      url: `/api/admin/imports/${batchId}`,
      headers: { cookie: adminCookie }
    });
    expect(batchCheck.json().status).toBe('COMPLETED');
    expect(batchCheck.json().importedCount).toBe(2);

    // 2. Customer creates order for 2 JP HTTPS ISP proxies
    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/customer/orders',
      headers: {
        cookie: customerCookie,
        'x-csrf-token': customerCsrf,
        'idempotency-key': `e2e-order-${tag}`
      },
      payload: {
        country: Country.JP,
        protocol: ProxyProtocol.HTTPS,
        proxyType: ProxyType.ISP,
        quantity: 2
      }
    });
    expect(orderRes.statusCode).toBe(201);
    const order = orderRes.json();
    orderId = order.id;
    expect(order.status).toBe(OrderStatus.PENDING_PAYMENT);
    expect(order.paymentSnapshot.bankName).toBe('MB Bank');

    // Customer must NOT see proxies before admin confirms delivery
    const preDeliveryProxies = await app.inject({
      method: 'GET',
      url: '/api/customer/proxies',
      headers: { cookie: customerCookie }
    });
    expect(preDeliveryProxies.json().proxies.length).toBe(0);

    // 3. Customer clicks "Tôi đã chuyển khoản" -> PAYMENT_REPORTED (NOT PAID!)
    const reportRes = await app.inject({
      method: 'POST',
      url: `/api/customer/orders/${orderId}/report-payment`,
      headers: { cookie: customerCookie, 'x-csrf-token': customerCsrf },
      payload: { transactionRef: `FT${tag}`, note: 'Đã chuyển đủ tiền' }
    });
    expect(reportRes.statusCode).toBe(201);
    expect(reportRes.json().status).toBe(OrderStatus.PAYMENT_REPORTED);

    // 4. Super Admin clicks "Xác nhận thanh toán" (test idempotent double-click!)
    const confirmPay1 = await app.inject({
      method: 'POST',
      url: `/api/admin/orders/${orderId}/confirm-payment`,
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: { reviewNote: 'Nhận đủ tiền MB Bank' }
    });
    expect(confirmPay1.statusCode).toBe(201);
    expect(confirmPay1.json().status).toBe(OrderStatus.PAID);

    const confirmPay2 = await app.inject({
      method: 'POST',
      url: `/api/admin/orders/${orderId}/confirm-payment`,
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: {}
    });
    expect(confirmPay2.statusCode).toBe(201);
    expect(confirmPay2.json().idempotent).toBe(true);

    // 5. Super Admin clicks "Xác nhận giao Proxy" (test idempotency!)
    const deliverRes1 = await app.inject({
      method: 'POST',
      url: `/api/admin/orders/${orderId}/confirm-delivery`,
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf }
    });
    expect(deliverRes1.statusCode).toBe(201);
    expect(deliverRes1.json().status).toBe(OrderStatus.DELIVERING);

    // Execute worker order-delivery twice to prove retry idempotency
    // (If a live BullMQ worker container is running, it may have already fulfilled the job in ms)
    const delRun1 = await processors.processOrderDelivery(orderId, adminUserId);
    expect(delRun1.deliveredCount === 2 || delRun1.alreadyCompleted === true).toBe(true);

    const delRun2 = await processors.processOrderDelivery(orderId, adminUserId);
    expect(delRun2.alreadyCompleted).toBe(true);

    // 6. Customer opens "Proxy của tôi" (password masked by default), reveals & exports TXT
    const myProxiesRes = await app.inject({
      method: 'GET',
      url: '/api/customer/proxies',
      headers: { cookie: customerCookie }
    });
    const myProxies = myProxiesRes.json().proxies;
    expect(myProxies.length).toBe(2);
    expect(myProxies[0].password).toBeNull();
    expect(myProxies[0].passwordMasked).toContain('•');

    const revealRes = await app.inject({
      method: 'GET',
      url: `/api/customer/proxies/${myProxies[0].id}/reveal`,
      headers: { cookie: customerCookie }
    });
    expect(revealRes.statusCode).toBe(200);
    expect(revealRes.json().password).toMatch(/^Pass!(111|222)$/);

    const exportRes = await app.inject({
      method: 'GET',
      url: '/api/customer/proxies/export?country=JP',
      headers: { cookie: customerCookie }
    });
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.body).toContain(`203.0.113.10:8080:jp_${tag}_1:Pass!111`);
    expect(exportRes.body).toContain(`[2001:db8::${tag.slice(-4)}]:8080:jp_${tag}_2:Pass!222`);
  });

  it('executes manual capacity flow: Manual Slot Reservation -> Cancel Restoration -> Admin Real Proxy Injection -> Customer Export', async () => {
    // 1. Admin creates a product with 10 manual fulfillment slots and 0 pre-imported proxies
    const createProdRes = await app.inject({
      method: 'POST',
      url: '/api/admin/products',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: {
        country: Country.SG,
        name: `SG Manual ${tag}`,
        slug: `sg-manual-${tag}`.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
        protocol: ProxyProtocol.SOCKS5,
        proxyType: ProxyType.RESIDENTIAL,
        durationDays: 30,
        costPriceVnd: 30000,
        salePriceVnd: 65000,
        manualStockCapacity: 10,
        description: 'Manual on-demand real proxy fulfillment test'
      }
    });
    expect(createProdRes.statusCode).toBe(201);
    manualProductId = createProdRes.json().id;
    expect(createProdRes.json().manualStockCapacity).toBe(10);

    // 2. Public catalog reflects availableStock >= 10
    const catalogRes = await app.inject({ method: 'GET', url: '/api/public/catalog' });
    expect(catalogRes.statusCode).toBe(200);
    const catalogProd = catalogRes
      .json()
      .products.find((p: { id: string }) => p.id === manualProductId);
    expect(catalogProd).toBeDefined();
    expect(catalogProd.availableStock).toBe(10);

    // 3. Customer orders 2 -> fulfillmentMode = MANUAL, capacity drops 10 -> 8
    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/customer/orders',
      headers: {
        cookie: customerCookie,
        'x-csrf-token': customerCsrf,
        'idempotency-key': `e2e-manual-order-${tag}`
      },
      payload: {
        country: Country.SG,
        protocol: ProxyProtocol.SOCKS5,
        proxyType: ProxyType.RESIDENTIAL,
        quantity: 2,
        productId: manualProductId
      }
    });
    expect(orderRes.statusCode).toBe(201);
    const manualOrder = orderRes.json();
    manualOrderIds.push(manualOrder.id);
    expect(manualOrder.fulfillmentMode).toBe('MANUAL');

    const prodAfterOrder = await prisma.product.findUnique({ where: { id: manualProductId } });
    expect(prodAfterOrder?.manualStockCapacity).toBe(8);

    // 4. Customer reports payment & Admin confirms payment
    const reportRes = await app.inject({
      method: 'POST',
      url: `/api/customer/orders/${manualOrder.id}/report-payment`,
      headers: { cookie: customerCookie, 'x-csrf-token': customerCsrf },
      payload: { transactionRef: `FTM${tag}`, note: 'CK manual order' }
    });
    expect(reportRes.statusCode).toBe(201);
    expect(reportRes.json().status).toBe(OrderStatus.PAYMENT_REPORTED);

    const confirmPayRes = await app.inject({
      method: 'POST',
      url: `/api/admin/orders/${manualOrder.id}/confirm-payment`,
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: { reviewNote: 'Đã nhận tiền đơn manual' }
    });
    expect(confirmPayRes.statusCode).toBe(201);
    expect(confirmPayRes.json().status).toBe(OrderStatus.PAID);

    // 5. Delivery validation: missing proxyLines or wrong count must be rejected
    const missingLinesRes = await app.inject({
      method: 'POST',
      url: `/api/admin/orders/${manualOrder.id}/confirm-delivery`,
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: {}
    });
    expect(missingLinesRes.statusCode).toBe(400);

    const wrongCountRes = await app.inject({
      method: 'POST',
      url: `/api/admin/orders/${manualOrder.id}/confirm-delivery`,
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: { proxyLines: `198.51.100.11:1080:sg_${tag}_1:RealPass!1` }
    });
    expect(wrongCountRes.statusCode).toBe(400);

    // 6. Super Admin delivers exact 2 real proxies (IPv4 + IPv6)
    const realLines = [
      `198.51.100.11:1080:sg_${tag}_1:RealPass!1`,
      `[2001:db8:abcd::${tag.slice(-4)}]:1080:sg_${tag}_2:RealPass!2`
    ].join('\n');

    const deliverRes = await app.inject({
      method: 'POST',
      url: `/api/admin/orders/${manualOrder.id}/confirm-delivery`,
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: { proxyLines: realLines, costPriceVnd: 28000 }
    });
    expect(deliverRes.statusCode).toBe(201);
    expect(deliverRes.json().status).toBe(OrderStatus.COMPLETED);
    expect(deliverRes.json().deliveredCount).toBe(2);

    // Idempotent retry on completed manual order
    const deliverRetry = await app.inject({
      method: 'POST',
      url: `/api/admin/orders/${manualOrder.id}/confirm-delivery`,
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: { proxyLines: realLines }
    });
    expect(deliverRetry.statusCode).toBe(201);
    expect(deliverRetry.json().alreadyQueued).toBe(true);

    // 7. Customer exports SG proxies and receives the exact real credentials
    const sgExport = await app.inject({
      method: 'GET',
      url: '/api/customer/proxies/export?country=SG',
      headers: { cookie: customerCookie }
    });
    expect(sgExport.statusCode).toBe(200);
    expect(sgExport.body).toContain(`198.51.100.11:1080:sg_${tag}_1:RealPass!1`);
    expect(sgExport.body).toContain(`[2001:db8:abcd::${tag.slice(-4)}]:1080:sg_${tag}_2:RealPass!2`);

    // 8. Customer orders 3 more (capacity 8 -> 5), then cancels -> capacity restored back to 8
    const cancelOrderRes = await app.inject({
      method: 'POST',
      url: '/api/customer/orders',
      headers: {
        cookie: customerCookie,
        'x-csrf-token': customerCsrf,
        'idempotency-key': `e2e-manual-cancel-${tag}`
      },
      payload: {
        country: Country.SG,
        protocol: ProxyProtocol.SOCKS5,
        proxyType: ProxyType.RESIDENTIAL,
        quantity: 3,
        productId: manualProductId
      }
    });
    expect(cancelOrderRes.statusCode).toBe(201);
    const cancelOrderId = cancelOrderRes.json().id;
    manualOrderIds.push(cancelOrderId);

    const prodAfterReserve = await prisma.product.findUnique({ where: { id: manualProductId } });
    expect(prodAfterReserve?.manualStockCapacity).toBe(5);

    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/customer/orders/${cancelOrderId}/cancel`,
      headers: { cookie: customerCookie, 'x-csrf-token': customerCsrf }
    });
    expect(cancelRes.statusCode).toBe(201);

    const prodAfterCancel = await prisma.product.findUnique({ where: { id: manualProductId } });
    expect(prodAfterCancel?.manualStockCapacity).toBe(8);
  });
});
