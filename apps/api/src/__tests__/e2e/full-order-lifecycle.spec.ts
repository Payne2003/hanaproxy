import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { OrderStatus, ProxyProtocol, ProxyType, UserRole } from '@prisma/client';
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../../bootstrap';
import { AuditService } from '../../common/audit.service';
import { CryptoService } from '../../common/crypto.service';
import { PrismaService } from '../../common/prisma.service';
import { Proxy6Service } from '../../common/proxy6.service';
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
  let mockProxy6Server: http.Server;
  let buyCallCount = 0;
  const purchasedByDescr = new Map<string, Array<Record<string, unknown>>>();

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
  let proxy6ProductId = '';
  const manualOrderIds: string[] = [];

  beforeAll(async () => {
    // Start local mock Proxy6 API server adhering strictly to https://proxy6.net/developers
    mockProxy6Server = http.createServer((req, res) => {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const parts = parsed.pathname.split('/').filter(Boolean); // ['api', key, method?]
      const key = parts[1];
      const method = parts[2] || '';

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      if (key !== 'p6_test_valid_key') {
        res.end(JSON.stringify({ status: 'no', error_id: 100, error: 'Error key' }));
        return;
      }

      if (!method) {
        res.end(JSON.stringify({ status: 'yes', user_id: '777', balance: '125.50', currency: 'USD' }));
        return;
      }
      if (method === 'getcountry') {
        res.end(
          JSON.stringify({
            status: 'yes',
            user_id: '777',
            balance: '125.50',
            currency: 'USD',
            list: ['us', 'de', 'gb', 'jp', 'sg', 'fr']
          })
        );
        return;
      }
      if (method === 'getcount') {
        res.end(
          JSON.stringify({
            status: 'yes',
            user_id: '777',
            balance: '125.50',
            currency: 'USD',
            count: 240
          })
        );
        return;
      }
      if (method === 'getproxy') {
        const descr = parsed.searchParams.get('descr') || '';
        const list = descr ? purchasedByDescr.get(descr) || [] : [];
        res.end(
          JSON.stringify({
            status: 'yes',
            user_id: '777',
            balance: '125.50',
            currency: 'USD',
            list_count: list.length,
            list
          })
        );
        return;
      }
      if (method === 'buy') {
        buyCallCount++;
        const count = Number.parseInt(parsed.searchParams.get('count') || '1', 10);
        const version = parsed.searchParams.get('version') || '4';
        const country = parsed.searchParams.get('country') || 'de';
        const type = parsed.searchParams.get('type') || 'http';
        const descr = parsed.searchParams.get('descr') || '';
        const unixEnd = Math.floor(Date.now() / 1000) + 30 * 86400;

        const items = Array.from({ length: count }).map((_, idx) => ({
          id: `${9000 + buyCallCount * 10 + idx}`,
          version,
          ip: `185.199.108.${20 + idx}`,
          host: `185.199.108.${20 + idx}`,
          port: String(7500 + idx),
          user: `p6_${country}_${idx}`,
          pass: `P6RealSecret!${idx}`,
          type,
          country,
          date: '2026-12-09 10:00:00',
          date_end: '2027-01-08 10:00:00',
          unixtime: Math.floor(Date.now() / 1000),
          unixtime_end: unixEnd,
          descr,
          active: '1'
        }));
        if (descr) {
          purchasedByDescr.set(descr, items);
        }
        res.end(
          JSON.stringify({
            status: 'yes',
            user_id: '777',
            balance: '121.90',
            currency: 'USD',
            order_id: 555001 + buyCallCount,
            count,
            price: 3.6,
            period: Number.parseInt(parsed.searchParams.get('period') || '30', 10),
            country,
            list: items
          })
        );
        return;
      }

      res.end(JSON.stringify({ status: 'no', error_id: 110, error: 'Error method' }));
    });

    await new Promise<void>((resolve) => mockProxy6Server.listen(0, '127.0.0.1', resolve));
    const p6Port = (mockProxy6Server.address() as { port: number }).port;
    process.env.PROXY6_API_BASE_URL = `http://127.0.0.1:${p6Port}/api`;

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
    const proxy6 = app.get(Proxy6Service);
    processors = new QueueProcessors(prisma, crypto, storage, redis, audit, queues, proxy6);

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
    if (proxy6ProductId) {
      await prisma.product.deleteMany({ where: { id: proxy6ProductId } });
    }
    if (orderId) {
      await prisma.order.deleteMany({ where: { id: orderId } });
    }
    await prisma.paymentConfig.updateMany({
      where: { id: 'default' },
      data: { proxy6ApiKeyEncrypted: null }
    });
    await prisma.user.deleteMany({
      where: { email: { in: [`${tag}_admin@example.test`, `${tag}_customer@example.test`] } }
    });
    await app.close();
    await new Promise<void>((resolve) => mockProxy6Server.close(() => resolve()));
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
        country: 'JP',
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
        country: 'JP',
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
    const createProdRes = await app.inject({
      method: 'POST',
      url: '/api/admin/products',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: {
        country: 'SG',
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

    const catalogRes = await app.inject({ method: 'GET', url: '/api/public/catalog' });
    expect(catalogRes.statusCode).toBe(200);
    const catalogProd = catalogRes
      .json()
      .products.find((p: { id: string }) => p.id === manualProductId);
    expect(catalogProd).toBeDefined();
    expect(catalogProd.availableStock).toBe(10);

    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/customer/orders',
      headers: {
        cookie: customerCookie,
        'x-csrf-token': customerCsrf,
        'idempotency-key': `e2e-manual-order-${tag}`
      },
      payload: {
        country: 'SG',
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

    const deliverRetry = await app.inject({
      method: 'POST',
      url: `/api/admin/orders/${manualOrder.id}/confirm-delivery`,
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: { proxyLines: realLines }
    });
    expect(deliverRetry.statusCode).toBe(201);
    expect(deliverRetry.json().alreadyQueued).toBe(true);

    const sgExport = await app.inject({
      method: 'GET',
      url: '/api/customer/proxies/export?country=SG',
      headers: { cookie: customerCookie }
    });
    expect(sgExport.statusCode).toBe(200);
    expect(sgExport.body).toContain(`198.51.100.11:1080:sg_${tag}_1:RealPass!1`);
    expect(sgExport.body).toContain(`[2001:db8:abcd::${tag.slice(-4)}]:1080:sg_${tag}_2:RealPass!2`);

    const cancelOrderRes = await app.inject({
      method: 'POST',
      url: '/api/customer/orders',
      headers: {
        cookie: customerCookie,
        'x-csrf-token': customerCsrf,
        'idempotency-key': `e2e-manual-cancel-${tag}`
      },
      payload: {
        country: 'SG',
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

  it('executes Proxy6 1-click flow: MFA Key Setup -> Global Country (DE) Product -> Order -> 1-Click Confirm Payment Auto-Buys & Delivers', async () => {
    // 1. Admin configures Proxy6 API key with step-up MFA
    const mfaCode = crypto.generateTotpCode(adminMfaSecret);
    const saveKeyRes = await app.inject({
      method: 'PUT',
      url: '/api/admin/settings/proxy6',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf, 'x-mfa-code': mfaCode },
      payload: { apiKey: 'p6_test_valid_key' }
    });
    expect(saveKeyRes.statusCode).toBe(200);
    expect(saveKeyRes.json().connected).toBe(true);
    expect(saveKeyRes.json().balance).toBe('125.50');

    // 2. Admin discovers available Proxy6 countries via getcountry
    const countriesRes = await app.inject({
      method: 'GET',
      url: '/api/admin/proxy6/countries?version=4',
      headers: { cookie: adminCookie }
    });
    expect(countriesRes.statusCode).toBe(200);
    const countryCodes = countriesRes.json().countries.map((c: { code: string }) => c.code);
    expect(countryCodes).toContain('DE');

    // 3. Admin enables a new Germany (DE) IPv4 Dedicated (version=4) SOCKS5 product
    const createP6Prod = await app.inject({
      method: 'POST',
      url: '/api/admin/products',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: {
        country: 'DE',
        name: `Proxy Đức (DE) — IPv4 Riêng ${tag}`,
        slug: `de-ipv4-socks5-${tag}`.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
        protocol: ProxyProtocol.SOCKS5,
        proxyType: ProxyType.DATACENTER,
        durationDays: 30,
        costPriceVnd: 35000,
        salePriceVnd: 69000,
        proxy6Enabled: true,
        proxy6Version: 4,
        description: 'Auto-fulfilled Germany IPv4 via Proxy6'
      }
    });
    expect(createP6Prod.statusCode).toBe(201);
    proxy6ProductId = createP6Prod.json().id;

    // 4. Public catalog & /api/public/countries/de expose live Proxy6 stock (240)
    const deDetail = await app.inject({ method: 'GET', url: '/api/public/countries/de' });
    expect(deDetail.statusCode).toBe(200);
    expect(deDetail.json().country.code).toBe('DE');
    expect(deDetail.json().country.availableStock).toBe(240);

    // 5. Customer orders 2 DE proxies -> fulfillmentMode = PROXY6
    const p6OrderRes = await app.inject({
      method: 'POST',
      url: '/api/customer/orders',
      headers: {
        cookie: customerCookie,
        'x-csrf-token': customerCsrf,
        'idempotency-key': `e2e-p6-order-${tag}`
      },
      payload: {
        productId: proxy6ProductId,
        country: 'DE',
        protocol: ProxyProtocol.SOCKS5,
        proxyType: ProxyType.DATACENTER,
        quantity: 2
      }
    });
    expect(p6OrderRes.statusCode).toBe(201);
    const p6Order = p6OrderRes.json();
    manualOrderIds.push(p6Order.id);
    expect(p6Order.fulfillmentMode).toBe('PROXY6');
    expect(p6Order.proxy6Version).toBe(4);

    // 6. Customer reports QR payment
    const repRes = await app.inject({
      method: 'POST',
      url: `/api/customer/orders/${p6Order.id}/report-payment`,
      headers: { cookie: customerCookie, 'x-csrf-token': customerCsrf },
      payload: { transactionRef: `FTP6${tag}`, note: 'CK DE Proxy6' }
    });
    expect(repRes.statusCode).toBe(201);

    // 7. Super Admin clicks 1-click "Xác nhận thanh toán" -> automatically transitions to DELIVERING!
    const beforeBuys = buyCallCount;
    const confirmP6Pay = await app.inject({
      method: 'POST',
      url: `/api/admin/orders/${p6Order.id}/confirm-payment`,
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: { reviewNote: '1-click Proxy6 confirm' }
    });
    expect(confirmP6Pay.statusCode).toBe(201);
    expect(confirmP6Pay.json().autoDispatch).toBe(true);
    expect(confirmP6Pay.json().status).toBe(OrderStatus.DELIVERING);

    // 8. Worker processes order-delivery (calls Proxy6 /buy once, encrypts & delivers; retry does NOT buy twice!)
    const run1 = await processors.processOrderDelivery(p6Order.id, adminUserId);
    expect(run1.deliveredCount === 2 || run1.alreadyCompleted === true).toBe(true);
    expect(buyCallCount).toBe(beforeBuys + 1);

    const run2 = await processors.processOrderDelivery(p6Order.id, adminUserId);
    expect(run2.alreadyCompleted).toBe(true);
    expect(buyCallCount).toBe(beforeBuys + 1);

    // 9. Customer exports DE proxies and receives the exact purchased Proxy6 credentials
    const deExport = await app.inject({
      method: 'GET',
      url: '/api/customer/proxies/export?country=DE',
      headers: { cookie: customerCookie }
    });
    expect(deExport.statusCode).toBe(200);
    expect(deExport.body).toContain('185.199.108.20:7500:p6_de_0:P6RealSecret!0');
    expect(deExport.body).toContain('185.199.108.21:7501:p6_de_1:P6RealSecret!1');
  });
});
