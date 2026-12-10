import nodeCrypto from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EdgeCryptoService } from '../crypto';
import worker from '../index';
import { clearIsolateL1Cache } from '../supabase';
import type { EdgeEnv, ExecutionContextLike } from '../types';

const TEST_ENC_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TEST_SESS_SECRET = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

function createBaseEnv(overrides?: Partial<EdgeEnv>): EdgeEnv {
  return {
    APP_NAME: 'BuyProxy',
    APP_ENV: 'development',
    COOKIE_SECURE: 'false',
    SUPABASE_URL: 'https://mock-project.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_mock_key_for_unit_test',
    SUPABASE_STORAGE_BUCKET: 'hanaproxy-private',
    SESSION_SECRET: TEST_SESS_SECRET,
    ENCRYPTION_KEY: TEST_ENC_KEY,
    PROXY6_API_KEY: 'p6_test_key_12345678',
    PROXY6_API_BASE_URL: 'https://mock-px6.test/api',
    BANK_NAME: 'MB Bank',
    BANK_ACCOUNT_NUMBER: '0395757650',
    BANK_ACCOUNT_HOLDER: 'TRAN QUOC TUAN',
    ...overrides
  };
}

const dummyCtx: ExecutionContextLike = {
  waitUntil: () => {}
};

describe('EdgeCryptoService <-> Node CryptoService binary compatibility', () => {
  it('cross-encrypts and cross-decrypts AES-256-GCM v1 ciphertexts and matches HMACs/TOTP', async () => {
    const edge = new EdgeCryptoService(TEST_ENC_KEY, TEST_SESS_SECRET);
    const nodeAesKey = nodeCrypto.createHash('sha256').update(TEST_ENC_KEY, 'utf8').digest();

    // 1. Edge encrypt -> Node decrypt
    const secretProxyPass = 'P@ss:w0rd!ViệtNam#2026';
    const edgeCipher = await edge.encrypt(secretProxyPass);
    expect(edgeCipher.startsWith('v1:')).toBe(true);

    const [, ivB64, tagB64, dataB64] = edgeCipher.split(':');
    const decipher = nodeCrypto.createDecipheriv(
      'aes-256-gcm',
      nodeAesKey,
      Buffer.from(ivB64, 'base64')
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const nodeDecrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final()
    ]).toString('utf8');
    expect(nodeDecrypted).toBe(secretProxyPass);

    // 2. Node encrypt -> Edge decrypt
    const iv2 = nodeCrypto.randomBytes(12);
    const cipher = nodeCrypto.createCipheriv('aes-256-gcm', nodeAesKey, iv2);
    const enc2 = Buffer.concat([cipher.update('NodeToEdgeSecret99', 'utf8'), cipher.final()]);
    const tag2 = cipher.getAuthTag();
    const nodeCipher = `v1:${iv2.toString('base64')}:${tag2.toString('base64')}:${enc2.toString('base64')}`;
    expect(await edge.decrypt(nodeCipher)).toBe('NodeToEdgeSecret99');

    // 3. Credential fingerprint & session token hash parity
    const edgeFp = await edge.credentialFingerprint('45.10.20.30', 8080, 'u1', 'p1');
    const nodeFp = nodeCrypto
      .createHmac('sha256', nodeAesKey)
      .update('45.10.20.30|8080|u1|p1')
      .digest('hex');
    expect(edgeFp).toBe(nodeFp);

    const edgeHash = await edge.hashToken('raw-session-token-xyz');
    const nodeHash = nodeCrypto
      .createHmac('sha256', TEST_SESS_SECRET)
      .update('raw-session-token-xyz')
      .digest('hex');
    expect(edgeHash).toBe(nodeHash);

    // 4. TOTP generation & verification
    const totpSecret = edge.generateTotpSecret();
    const code = await edge.generateTotpCode(totpSecret, 1_700_000_000_000);
    expect(code).toMatch(/^\d{6}$/);
    expect(await edge.verifyTotpCode(totpSecret, code, 1, 1_700_000_000_000)).toBe(true);
    expect(await edge.verifyTotpCode(totpSecret, '000000', 0, 1_700_000_000_000)).toBe(
      code === '000000'
    );
  });
});

describe('Cloudflare Edge Worker routing, security guards & Proxy6 1-click fulfillment', () => {
  afterEach(() => {
    clearIsolateL1Cache();
    vi.restoreAllMocks();
  });

  it('serves /api/health and dynamically falls back /proxy/:country to /proxy/_ static asset', async () => {
    const env = createBaseEnv({
      ASSETS: {
        async fetch(input) {
          const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
          if (u.pathname === '/proxy/_') {
            return new Response('<html>Country Shell</html>', {
              status: 200,
              headers: { 'content-type': 'text/html' }
            });
          }
          if (u.pathname === '/proxy/_.txt') {
            return new Response('RSC_PAYLOAD', {
              status: 200,
              headers: { 'content-type': 'text/plain' }
            });
          }
          return new Response('Not Found', { status: 404 });
        }
      }
    });

    const healthResp = await worker.fetch(
      new Request('https://buyproxy.example.com/api/health'),
      env,
      dummyCtx
    );
    expect(healthResp.status).toBe(200);
    const healthJson = (await healthResp.json()) as { status: string; runtime: string };
    expect(healthJson.status).toBe('ok');
    expect(healthJson.runtime).toBe('cloudflare-edge');
    expect(healthResp.headers.get('X-Frame-Options')).toBe('DENY');

    // Dynamic Sweden /proxy/se fallback
    const seHtml = await worker.fetch(
      new Request('https://buyproxy.example.com/proxy/se'),
      env,
      dummyCtx
    );
    expect(seHtml.status).toBe(200);
    expect(await seHtml.text()).toContain('Country Shell');

    // Dynamic Sweden RSC /proxy/se.txt fallback
    const seRsc = await worker.fetch(
      new Request('https://buyproxy.example.com/proxy/se.txt?_rsc=123'),
      env,
      dummyCtx
    );
    expect(seRsc.status).toBe(200);
    expect(await seRsc.text()).toBe('RSC_PAYLOAD');
  });

  it('enforces Auth, RBAC, Admin MFA, CSRF, and executes 1-click Proxy6 auto-buy & encrypted delivery', async () => {
    const cryptoSvc = new EdgeCryptoService(TEST_ENC_KEY, TEST_SESS_SECRET);
    const adminRawToken = 'admin-raw-token';
    const adminTokenHash = await cryptoSvc.hashToken(adminRawToken);
    const customerRawToken = 'customer-raw-token';
    const customerTokenHash = await cryptoSvc.hashToken(customerRawToken);

    let storedProxyItems: Array<Record<string, unknown>> = [];
    let proxy6BuyCalls = 0;

    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const u = new URL(urlStr);

      // Verify sb_secret_ key does NOT send invalid Bearer header to Supabase
      if (u.hostname === 'mock-project.supabase.co') {
        const hdrs = new Headers(init?.headers);
        expect(hdrs.get('apikey')).toBe('sb_secret_mock_key_for_unit_test');
        expect(hdrs.get('Authorization')).toBeNull();

        if (u.pathname === '/rest/v1/sessions') {
          const th = u.searchParams.get('token_hash');
          if (th === `eq.${adminTokenHash}`) {
            return new Response(
              JSON.stringify([
                {
                  id: 'sess-admin',
                  user_id: 'user-admin',
                  token_hash: adminTokenHash,
                  csrf_token: 'csrf-admin-123',
                  mfa_verified_at: '2026-12-10T01:00:00',
                  reauth_until: null,
                  expires_at: '2029-12-10T01:00:00',
                  revoked_at: null,
                  created_at: '2026-12-10T01:00:00'
                }
              ]),
              { status: 200 }
            );
          }
          if (th === `eq.${customerTokenHash}`) {
            return new Response(
              JSON.stringify([
                {
                  id: 'sess-cust',
                  user_id: 'user-cust',
                  token_hash: customerTokenHash,
                  csrf_token: 'csrf-cust-123',
                  mfa_verified_at: null,
                  reauth_until: null,
                  expires_at: '2029-12-10T01:00:00',
                  revoked_at: null,
                  created_at: '2026-12-10T01:00:00'
                }
              ]),
              { status: 200 }
            );
          }
          return new Response('[]', { status: 200 });
        }

        if (u.pathname === '/rest/v1/users') {
          const idEq = u.searchParams.get('id');
          if (idEq === 'eq.user-admin') {
            return new Response(
              JSON.stringify([
                {
                  id: 'user-admin',
                  google_sub: 'sub-admin',
                  email: 'admin@example.com',
                  email_verified: true,
                  full_name: 'Super Admin',
                  avatar_url: null,
                  role: 'SUPER_ADMIN',
                  status: 'ACTIVE',
                  mfa_enabled: true,
                  mfa_secret_encrypted: null,
                  last_login_at: '2026-12-10T01:00:00',
                  created_at: '2026-12-10T01:00:00',
                  updated_at: '2026-12-10T01:00:00'
                }
              ]),
              { status: 200 }
            );
          }
          if (idEq === 'eq.user-cust') {
            return new Response(
              JSON.stringify([
                {
                  id: 'user-cust',
                  google_sub: 'sub-cust',
                  email: 'buyer@example.com',
                  email_verified: true,
                  full_name: 'Buyer',
                  avatar_url: null,
                  role: 'CUSTOMER',
                  status: 'ACTIVE',
                  mfa_enabled: false,
                  mfa_secret_encrypted: null,
                  last_login_at: '2026-12-10T01:00:00',
                  created_at: '2026-12-10T01:00:00',
                  updated_at: '2026-12-10T01:00:00'
                }
              ]),
              { status: 200 }
            );
          }
        }

        if (u.pathname === '/rest/v1/rpc/bp_check_rate_limit') {
          return new Response(JSON.stringify({ allowed: true, remaining: 10, retryAfterSec: 1 }), {
            status: 200
          });
        }

        if (u.pathname === '/rest/v1/rpc/bp_confirm_payment') {
          return new Response(
            JSON.stringify({
              idempotent: false,
              autoDispatch: true,
              fulfillmentMode: 'PROXY6',
              status: 'DELIVERING',
              orderCode: 'HP-20261210-DE01'
            }),
            { status: 200 }
          );
        }

        if (u.pathname === '/rest/v1/orders') {
          return new Response(
            JSON.stringify([
              {
                id: 'ord-de-1',
                order_code: 'HP-20261210-DE01',
                customer_id: 'user-cust',
                product_id: 'prod-de-v4',
                country: 'DE',
                protocol: 'SOCKS5',
                proxy_type: 'DATACENTER',
                quantity: 2,
                status: 'DELIVERING',
                fulfillment_mode: 'PROXY6',
                proxy6_version: 4
              }
            ]),
            { status: 200 }
          );
        }

        if (u.pathname === '/rest/v1/products') {
          return new Response(
            JSON.stringify([{ id: 'prod-de-v4', duration_days: 30, proxy6_version: 4 }]),
            { status: 200 }
          );
        }

        if (u.pathname === '/rest/v1/payment_configs') {
          return new Response(JSON.stringify([{ id: 'default', proxy6_api_key_encrypted: null }]), {
            status: 200
          });
        }

        if (u.pathname === '/rest/v1/rpc/bp_complete_proxy6_order') {
          const body = JSON.parse(String(init?.body || '{}')) as {
            p_items: Array<Record<string, unknown>>;
          };
          storedProxyItems = body.p_items.map((it, idx) => ({
            id: `proxy-${idx + 1}`,
            owner_id: 'user-cust',
            country: 'DE',
            host: it.host,
            port: it.port,
            ip_version: it.ipVersion,
            username_encrypted: it.usernameEncrypted,
            password_encrypted: it.passwordEncrypted,
            protocol: 'SOCKS5',
            proxy_type: 'DATACENTER',
            status: 'DELIVERED',
            reserved_order_id: 'ord-de-1',
            delivered_at: '2026-12-10T02:00:00',
            expires_at: it.expiresAt
          }));
          return new Response(
            JSON.stringify({
              deliveredCount: storedProxyItems.length,
              alreadyCompleted: false,
              customerId: 'user-cust',
              orderCode: 'HP-20261210-DE01'
            }),
            { status: 200 }
          );
        }

        if (u.pathname === '/rest/v1/proxy_items') {
          return new Response(JSON.stringify(storedProxyItems), { status: 200 });
        }

        if (u.pathname === '/rest/v1/audit_logs' || u.pathname === '/rest/v1/edge_cache') {
          return new Response(JSON.stringify([{}]), { status: 200 });
        }
      }

      // Mock Proxy6 API
      if (u.hostname === 'mock-px6.test') {
        if (u.pathname.endsWith('/getproxy')) {
          return new Response(JSON.stringify({ status: 'yes', list: {} }), { status: 200 });
        }
        if (u.pathname.endsWith('/buy')) {
          proxy6BuyCalls++;
          expect(u.searchParams.get('country')).toBe('de');
          expect(u.searchParams.get('version')).toBe('4');
          expect(u.searchParams.get('type')).toBe('socks');
          expect(u.searchParams.get('descr')).toBe('HP-20261210-DE01');
          return new Response(
            JSON.stringify({
              status: 'yes',
              order_id: 998877,
              price: 3.6,
              currency: 'USD',
              balance: '46.40',
              list: [
                {
                  id: '701',
                  host: '185.20.30.41',
                  port: '1080',
                  user: 'dep6u1',
                  pass: 'dep6secret1',
                  version: '4',
                  unixtime_end: 1800000000
                },
                {
                  id: '702',
                  host: '185.20.30.42',
                  port: '1080',
                  user: 'dep6u2',
                  pass: 'dep6secret2',
                  version: '4',
                  unixtime_end: 1800000000
                }
              ]
            }),
            { status: 200 }
          );
        }
      }

      return realFetch(input, init);
    });

    const env = createBaseEnv();

    // 1. Unauthenticated -> 401
    const unauth = await worker.fetch(
      new Request('https://buyproxy.example.com/api/admin/dashboard'),
      env,
      dummyCtx
    );
    expect(unauth.status).toBe(401);

    // 2. Customer trying to hit /api/admin/* -> 403 RBAC block
    const rbacBlock = await worker.fetch(
      new Request('https://buyproxy.example.com/api/admin/dashboard', {
        headers: { Cookie: `hp_session=${customerRawToken}` }
      }),
      env,
      dummyCtx
    );
    expect(rbacBlock.status).toBe(403);

    // 3. Admin mutation WITHOUT X-CSRF-Token -> 403 CSRF block
    const csrfBlock = await worker.fetch(
      new Request('https://buyproxy.example.com/api/admin/orders/ord-de-1/confirm-payment', {
        method: 'POST',
        headers: {
          Cookie: `hp_session=${adminRawToken}; hp_csrf=csrf-admin-123`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ autoDeliver: true })
      }),
      env,
      dummyCtx
    );
    expect(csrfBlock.status).toBe(403);

    // 4. Admin 1-click confirm-payment WITH valid session + MFA + CSRF -> Auto-buys Proxy6 & delivers!
    const confirmResp = await worker.fetch(
      new Request('https://buyproxy.example.com/api/admin/orders/ord-de-1/confirm-payment', {
        method: 'POST',
        headers: {
          Cookie: `hp_session=${adminRawToken}; hp_csrf=csrf-admin-123`,
          'X-CSRF-Token': 'csrf-admin-123',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ reviewNote: 'Đã nhận MB Bank', autoDeliver: true })
      }),
      env,
      dummyCtx
    );
    expect(confirmResp.status).toBe(200);
    const confirmJson = (await confirmResp.json()) as {
      ok: boolean;
      status: string;
      autoDispatch: boolean;
      fulfillmentMode: string;
    };
    expect(confirmJson.ok).toBe(true);
    expect(confirmJson.autoDispatch).toBe(true);
    expect(confirmJson.fulfillmentMode).toBe('PROXY6');
    expect(confirmJson.status).toBe('COMPLETED');
    expect(proxy6BuyCalls).toBe(1);
    expect(storedProxyItems).toHaveLength(2);
    // Stored credentials must be encrypted, never plaintext!
    expect(String(storedProxyItems[0].password_encrypted)).toMatch(/^v1:/);
    expect(String(storedProxyItems[0].password_encrypted)).not.toContain('dep6secret1');

    // 5. Customer exports TXT of owned proxies -> receives decrypted IP:PORT:USER:PASS
    const exportResp = await worker.fetch(
      new Request('https://buyproxy.example.com/api/customer/proxies/export?country=DE', {
        headers: { Cookie: `hp_session=${customerRawToken}` }
      }),
      env,
      dummyCtx
    );
    expect(exportResp.status).toBe(200);
    expect(exportResp.headers.get('Cache-Control')).toContain('no-store');
    const txt = await exportResp.text();
    expect(txt).toBe(
      '185.20.30.41:1080:dep6u1:dep6secret1\n185.20.30.42:1080:dep6u2:dep6secret2'
    );
  });
});
