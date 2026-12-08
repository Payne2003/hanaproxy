import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { UserRole } from '@prisma/client';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GoogleOidcService } from '../../auth/google-oidc.service';
import { createApiApp } from '../../bootstrap';
import { CryptoService } from '../../common/crypto.service';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';

function extractCookieHeader(setCookies: string | string[] | undefined): string {
  if (!setCookies) return '';
  const list = Array.isArray(setCookies) ? setCookies : [setCookies];
  return list.map((c) => c.split(';')[0]).join('; ');
}

describe('Security Suite (RBAC, MFA, CSRF, IDOR, OIDC JWKS, Cache-Control)', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaService;
  let crypto: CryptoService;
  let redis: RedisService;
  const tag = `sec_${Date.now()}`;
  const testSecret = process.env.TEST_AUTH_SECRET || 'hanaproxy_test_secret_local';

  let customerACookie = '';
  let customerACsrf = '';
  let customerBCookie = '';
  let customerBCsrf = '';
  let adminCookie = '';
  let adminCsrf = '';
  let adminMfaSecret = '';

  beforeAll(async () => {
    process.env.TEST_AUTH_SECRET = testSecret;
    app = await createApiApp();
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    prisma = app.get(PrismaService);
    crypto = app.get(CryptoService);
    redis = app.get(RedisService);

    // Create Customer A, Customer B, and Super Admin sessions via non-prod test harness
    const resA = await app.inject({
      method: 'POST',
      url: '/api/auth/test-session',
      headers: { 'x-test-auth-secret': testSecret },
      payload: { email: `${tag}_a@example.test`, fullName: 'Customer A', role: UserRole.CUSTOMER }
    });
    customerACookie = extractCookieHeader(resA.headers['set-cookie']);
    customerACsrf = resA.json().csrfToken;

    const resB = await app.inject({
      method: 'POST',
      url: '/api/auth/test-session',
      headers: { 'x-test-auth-secret': testSecret },
      payload: { email: `${tag}_b@example.test`, fullName: 'Customer B', role: UserRole.CUSTOMER }
    });
    customerBCookie = extractCookieHeader(resB.headers['set-cookie']);
    customerBCsrf = resB.json().csrfToken;

    const resAdmin = await app.inject({
      method: 'POST',
      url: '/api/auth/test-session',
      headers: { 'x-test-auth-secret': testSecret },
      payload: {
        email: `${tag}_admin@example.test`,
        fullName: 'Super Admin',
        role: UserRole.SUPER_ADMIN,
        mfaVerified: false
      }
    });
    adminCookie = extractCookieHeader(resAdmin.headers['set-cookie']);
    adminCsrf = resAdmin.json().csrfToken;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: {
        email: {
          in: [`${tag}_a@example.test`, `${tag}_b@example.test`, `${tag}_admin@example.test`]
        }
      }
    });
    await app.close();
  });

  it('rejects unauthenticated access to customer and admin endpoints', async () => {
    const r1 = await app.inject({ method: 'GET', url: '/api/customer/dashboard' });
    const r2 = await app.inject({ method: 'GET', url: '/api/admin/dashboard' });
    expect(r1.statusCode).toBe(401);
    expect(r2.statusCode).toBe(401);
  });

  it('prevents CUSTOMER from accessing /api/admin/* (server-side RBAC)', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/api/admin/dashboard',
      headers: { cookie: customerACookie }
    });
    expect(r.statusCode).toBe(403);
  });

  it('blocks SUPER_ADMIN without TOTP MFA verification, then allows after MFA setup & verify', async () => {
    const blocked = await app.inject({
      method: 'GET',
      url: '/api/admin/dashboard',
      headers: { cookie: adminCookie }
    });
    expect(blocked.statusCode).toBe(403);

    // Setup MFA
    const setupRes = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/setup',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf }
    });
    expect(setupRes.statusCode).toBe(201);
    adminMfaSecret = setupRes.json().secret;

    // Verify MFA with live TOTP code
    const code = crypto.generateTotpCode(adminMfaSecret);
    const verifyRes = await app.inject({
      method: 'POST',
      url: '/api/auth/mfa/verify',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: { code }
    });
    expect(verifyRes.statusCode).toBe(201);

    // Now /api/admin/dashboard succeeds
    const allowed = await app.inject({
      method: 'GET',
      url: '/api/admin/dashboard',
      headers: { cookie: adminCookie }
    });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.headers['cache-control']).toContain('no-store');
  });

  it('enforces CSRF token on state-changing POST requests', async () => {
    const noCsrf = await app.inject({
      method: 'POST',
      url: '/api/customer/support',
      headers: { cookie: customerACookie },
      payload: { subject: 'CSRF Test', message: 'Should be blocked without CSRF header' }
    });
    expect(noCsrf.statusCode).toBe(403);
  });

  it('enforces step-up MFA re-auth when changing bank/QR settings and records audit log', async () => {
    const rejected = await app.inject({
      method: 'PUT',
      url: '/api/admin/settings/payment',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: {
        bankName: 'Techcombank',
        bankAccountNumber: '190012345678',
        bankAccountHolder: 'HANAPROXY',
        paymentInstructions: 'Chuyển khoản đúng nội dung',
        reservationTtlMinutes: 30
      }
    });
    expect(rejected.statusCode).toBe(403);

    const freshCode = crypto.generateTotpCode(adminMfaSecret);
    const ok = await app.inject({
      method: 'PUT',
      url: '/api/admin/settings/payment',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf, 'x-mfa-code': freshCode },
      payload: {
        bankName: 'Techcombank',
        bankAccountNumber: '190012345678',
        bankAccountHolder: 'HANAPROXY',
        paymentInstructions: 'Chuyển khoản đúng nội dung',
        reservationTtlMinutes: 30
      }
    });
    expect(ok.statusCode).toBe(200);
  });

  it('prevents IDOR: Customer B cannot access Customer A support ticket or proxies', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/customer/support',
      headers: { cookie: customerACookie, 'x-csrf-token': customerACsrf },
      payload: { subject: 'Private Ticket', message: 'Customer A private ticket details' }
    });
    expect(created.statusCode).toBe(201);
    const ticketId = created.json().id;

    const idorAttempt = await app.inject({
      method: 'POST',
      url: `/api/customer/support/${ticketId}/messages`,
      headers: { cookie: customerBCookie, 'x-csrf-token': customerBCsrf },
      payload: { body: 'Unauthorized reply from B' }
    });
    expect(idorAttempt.statusCode).toBe(404);

    // Ensure proxy endpoint sets strict no-store cache headers
    const proxyRes = await app.inject({
      method: 'GET',
      url: '/api/customer/proxies',
      headers: { cookie: customerACookie }
    });
    expect(proxyRes.statusCode).toBe(200);
    expect(proxyRes.headers['cache-control']).toContain('no-store');
  });

  it('verifies Google OIDC ID token signature, iss, aud, nonce, and email_verified using real JWKS', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'test-key-1';
    jwk.use = 'sig';
    jwk.alg = 'RS256';

    const jwksServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
    });
    await new Promise<void>((resolve) => jwksServer.listen(0, '127.0.0.1', resolve));
    const port = (jwksServer.address() as { port: number }).port;

    const prevClientId = process.env.GOOGLE_CLIENT_ID;
    const prevJwks = process.env.GOOGLE_JWKS_URI;
    process.env.GOOGLE_CLIENT_ID = 'test-google-client-id.apps.googleusercontent.com';
    process.env.GOOGLE_JWKS_URI = `http://127.0.0.1:${port}/jwks`;

    try {
      const oidc = new GoogleOidcService(crypto, redis);

      const validJwt = await new SignJWT({
        email: 'verified.user@gmail.com',
        email_verified: true,
        name: 'Verified User',
        nonce: 'nonce-123'
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
        .setIssuer('https://accounts.google.com')
        .setAudience('test-google-client-id.apps.googleusercontent.com')
        .setSubject('109876543210987654321')
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);

      const identity = await oidc.verifyIdToken(validJwt, 'nonce-123');
      expect(identity.googleSub).toBe('109876543210987654321');
      expect(identity.email).toBe('verified.user@gmail.com');

      // Wrong nonce must fail
      await expect(oidc.verifyIdToken(validJwt, 'wrong-nonce')).rejects.toThrow();

      // Unverified email must fail
      const unverifiedJwt = await new SignJWT({
        email: 'unverified@gmail.com',
        email_verified: false,
        nonce: 'nonce-456'
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
        .setIssuer('https://accounts.google.com')
        .setAudience('test-google-client-id.apps.googleusercontent.com')
        .setSubject('2222222222222')
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);

      await expect(oidc.verifyIdToken(unverifiedJwt, 'nonce-456')).rejects.toThrow();
    } finally {
      process.env.GOOGLE_CLIENT_ID = prevClientId;
      process.env.GOOGLE_JWKS_URI = prevJwks;
      jwksServer.close();
    }
  });
});
