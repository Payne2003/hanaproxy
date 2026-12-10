import {
  COUNTRY_CODES,
  formatProxyLine,
  getCountryMetadata,
  isValidCountryCode,
  parseProxyLine
} from '@hanaproxy/shared';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { EdgeCryptoService } from './crypto';
import {
  mapAuditLog,
  mapExportJob,
  mapImportBatch,
  mapNotification,
  mapOrder,
  mapPaymentSubmission,
  mapProduct,
  mapSession,
  mapUser,
  normalizeUtcIso
} from './mappers';
import { EdgeProxy6Service } from './proxy6';
import { formatPostgrestIn, SupabaseEdgeClient } from './supabase';
import {
  AuthenticatedContext,
  DbSessionRow,
  DbUserRow,
  EdgeEnv,
  HttpError,
  ProxyProtocol,
  ProxyType
} from './types';

function randomOrderSuffix(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(3));
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return hex.toUpperCase();
}

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

export class EdgeAppServices {
  public readonly db: SupabaseEdgeClient;
  public readonly crypto: EdgeCryptoService;
  public readonly proxy6: EdgeProxy6Service;

  constructor(public readonly env: EdgeEnv) {
    if (!env.ENCRYPTION_KEY || !env.SESSION_SECRET) {
      throw new HttpError(
        503,
        'MISSING_SECURITY_SECRETS: Vui lòng cấu hình SESSION_SECRET và ENCRYPTION_KEY trên Cloudflare Variables.'
      );
    }
    this.db = new SupabaseEdgeClient(env);
    this.crypto = new EdgeCryptoService(env.ENCRYPTION_KEY, env.SESSION_SECRET);
    this.proxy6 = new EdgeProxy6Service(env, this.db, this.crypto);
  }

  getAppOrigin(reqUrl: URL): string {
    const configured = (this.env.APP_URL || '').trim().replace(/\/+$/, '');
    return configured || reqUrl.origin;
  }

  getGoogleRedirectUri(reqUrl: URL): string {
    const configured = (this.env.GOOGLE_REDIRECT_URI || '').trim();
    return configured || `${this.getAppOrigin(reqUrl)}/api/auth/google/callback`;
  }

  isCookieSecure(reqUrl: URL): boolean {
    if (this.env.COOKIE_SECURE === 'false') return false;
    if (this.env.COOKIE_SECURE === 'true') return true;
    return reqUrl.protocol === 'https:' || this.env.APP_ENV === 'production';
  }

  async logAudit(entry: {
    actorId?: string | null;
    actorRole?: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.db.insert('audit_logs', {
        actor_id: entry.actorId ?? null,
        actor_role: entry.actorRole ?? null,
        action: entry.action,
        resource_type: entry.resourceType,
        resource_id: entry.resourceId ?? null,
        ip_address: entry.ipAddress ?? null,
        user_agent: entry.userAgent ? entry.userAgent.slice(0, 250) : null,
        metadata: entry.metadata ?? {}
      });
    } catch {
      // Audit failures must not crash already-committed user operations
    }
  }

  async enforceRateLimit(bucket: string, identifier: string, max: number, windowSec: number): Promise<void> {
    const rl = await this.db.checkRateLimit(`rl:${bucket}:${identifier}`, max, windowSec);
    if (!rl.allowed) {
      throw new HttpError(
        429,
        `RATE_LIMIT_EXCEEDED: Quá nhiều yêu cầu, vui lòng thử lại sau ${rl.retryAfterSec} giây.`
      );
    }
  }

  // ===== GOOGLE OIDC & SESSION AUTH =====
  isGoogleConfigured(): boolean {
    return Boolean((this.env.GOOGLE_CLIENT_ID || '').trim() && (this.env.GOOGLE_CLIENT_SECRET || '').trim());
  }

  async createGoogleAuthorizationUrl(reqUrl: URL, redirectTo = '/customer/dashboard'): Promise<string> {
    if (!this.isGoogleConfigured()) {
      throw new HttpError(
        503,
        'GOOGLE_OAUTH_NOT_CONFIGURED: Chưa cấu hình GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET trên Cloudflare.'
      );
    }

    const safeRedirect =
      redirectTo.startsWith('/') && !redirectTo.startsWith('//')
        ? redirectTo
        : '/customer/dashboard';

    const state = this.crypto.randomToken(24);
    const nonce = this.crypto.randomToken(24);
    const codeVerifier = this.crypto.randomToken(48);
    const codeChallenge = await this.crypto.pkceChallenge(codeVerifier);
    const expiresAt = new Date(Date.now() + 600 * 1000).toISOString();

    await this.db.insert('oauth_states', {
      state,
      nonce,
      code_verifier: codeVerifier,
      redirect_to: safeRedirect,
      expires_at: expiresAt
    });

    const authEndpoint =
      (this.env.GOOGLE_AUTH_ENDPOINT || '').trim() ||
      'https://accounts.google.com/o/oauth2/v2/auth';

    const params = new URLSearchParams({
      client_id: (this.env.GOOGLE_CLIENT_ID || '').trim(),
      redirect_uri: this.getGoogleRedirectUri(reqUrl),
      response_type: 'code',
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'select_account'
    });

    return `${authEndpoint}?${params.toString()}`;
  }

  async verifyGoogleCallback(reqUrl: URL, code: string, state: string) {
    if (!code || !state) {
      throw new HttpError(400, 'MISSING_OAUTH_CODE_OR_STATE');
    }

    const consumed = await this.db.rpc<{
      nonce: string;
      codeVerifier: string;
      redirectTo: string;
    } | null>('bp_consume_oauth_state', { p_state: state });

    if (!consumed || !consumed.nonce || !consumed.codeVerifier) {
      throw new HttpError(401, 'INVALID_OR_EXPIRED_OAUTH_STATE');
    }

    const tokenEndpoint =
      (this.env.GOOGLE_TOKEN_ENDPOINT || '').trim() || 'https://oauth2.googleapis.com/token';
    const clientId = (this.env.GOOGLE_CLIENT_ID || '').trim();
    const clientSecret = (this.env.GOOGLE_CLIENT_SECRET || '').trim();

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: this.getGoogleRedirectUri(reqUrl),
      code_verifier: consumed.codeVerifier
    });

    const tokenResp = await fetch(tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    if (!tokenResp.ok) {
      throw new HttpError(401, 'GOOGLE_TOKEN_EXCHANGE_FAILED');
    }

    const tokenJson = (await tokenResp.json()) as { id_token?: string };
    if (!tokenJson.id_token) {
      throw new HttpError(401, 'MISSING_ID_TOKEN');
    }

    const jwksUri =
      (this.env.GOOGLE_JWKS_URI || '').trim() || 'https://www.googleapis.com/oauth2/v3/certs';
    let jwks = jwksCache.get(jwksUri);
    if (!jwks) {
      jwks = createRemoteJWKSet(new URL(jwksUri));
      jwksCache.set(jwksUri, jwks);
    }

    const allowedIssuers = Array.from(
      new Set([
        (this.env.GOOGLE_OIDC_ISSUER || 'https://accounts.google.com').trim(),
        'https://accounts.google.com',
        'accounts.google.com'
      ])
    );

    const { payload } = await jwtVerify(tokenJson.id_token, jwks, {
      issuer: allowedIssuers,
      audience: clientId
    });

    if (!payload.sub || typeof payload.sub !== 'string') {
      throw new HttpError(401, 'INVALID_GOOGLE_SUBJECT');
    }
    if (payload.nonce !== consumed.nonce) {
      throw new HttpError(401, 'INVALID_OIDC_NONCE');
    }
    if (payload.email_verified !== true || typeof payload.email !== 'string') {
      throw new HttpError(401, 'GOOGLE_EMAIL_NOT_VERIFIED');
    }

    const email = payload.email.trim().toLowerCase();
    const fullName =
      typeof payload.name === 'string' && payload.name.trim()
        ? payload.name.trim()
        : email.split('@')[0];
    const avatarUrl =
      typeof payload.picture === 'string' && payload.picture.startsWith('https://')
        ? payload.picture
        : null;

    return {
      identity: {
        googleSub: payload.sub,
        email,
        emailVerified: true,
        fullName,
        avatarUrl
      },
      redirectTo: consumed.redirectTo
    };
  }

  async signInWithVerifiedGoogleIdentity(
    identity: {
      googleSub: string;
      email: string;
      emailVerified: boolean;
      fullName: string;
      avatarUrl: string | null;
    },
    meta: { ipAddress: string; userAgent: string }
  ) {
    const email = identity.email.toLowerCase();
    const nowIso = new Date().toISOString();

    const bootstrapBySub = await this.db.selectOne<{
      id: string;
      activated_at: string | null;
    }>('super_admin_bootstraps', { google_sub: `eq.${identity.googleSub}` });
    const bootstrapByEmail = bootstrapBySub
      ? null
      : await this.db.selectOne<{ id: string; activated_at: string | null }>(
          'super_admin_bootstraps',
          { email: `eq.${email}` }
        );
    const bootstrapRecord = bootstrapBySub ?? bootstrapByEmail;

    const envBootstrapEmail = (this.env.SUPER_ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase();
    const isEligibleSuperAdmin = Boolean(
      bootstrapRecord || (envBootstrapEmail && envBootstrapEmail === email)
    );

    let user = await this.db.selectOne<DbUserRow>('users', {
      google_sub: `eq.${identity.googleSub}`
    });

    if (!user) {
      const byEmail = await this.db.selectOne<DbUserRow>('users', { email: `eq.${email}` });
      if (byEmail) {
        if (byEmail.google_sub && byEmail.google_sub !== identity.googleSub) {
          throw new HttpError(401, 'GOOGLE_IDENTITY_MISMATCH');
        }
        const updatedRows = await this.db.update<DbUserRow>(
          'users',
          { id: `eq.${byEmail.id}` },
          {
            google_sub: identity.googleSub,
            email_verified: true,
            full_name: identity.fullName,
            avatar_url: identity.avatarUrl,
            last_login_at: nowIso,
            updated_at: nowIso,
            role:
              byEmail.role === 'SUPER_ADMIN' || isEligibleSuperAdmin ? 'SUPER_ADMIN' : 'CUSTOMER'
          }
        );
        user = updatedRows[0];
      }
    }

    if (!user) {
      user = await this.db.insert<DbUserRow>('users', {
        google_sub: identity.googleSub,
        email,
        email_verified: true,
        full_name: identity.fullName,
        avatar_url: identity.avatarUrl,
        role: isEligibleSuperAdmin ? 'SUPER_ADMIN' : 'CUSTOMER',
        status: 'ACTIVE',
        last_login_at: nowIso,
        created_at: nowIso,
        updated_at: nowIso
      });
    } else {
      const targetRole =
        user.role === 'SUPER_ADMIN' || isEligibleSuperAdmin ? 'SUPER_ADMIN' : 'CUSTOMER';
      const updatedRows = await this.db.update<DbUserRow>(
        'users',
        { id: `eq.${user.id}` },
        {
          email,
          email_verified: true,
          full_name: identity.fullName,
          avatar_url: identity.avatarUrl,
          role: targetRole,
          last_login_at: nowIso,
          updated_at: nowIso
        }
      );
      user = updatedRows[0] ?? user;
    }

    if (bootstrapRecord && !bootstrapRecord.activated_at) {
      await this.db.update(
        'super_admin_bootstraps',
        { id: `eq.${bootstrapRecord.id}` },
        { google_sub: identity.googleSub, activated_at: nowIso }
      );
    }

    if (user.status !== 'ACTIVE') {
      throw new HttpError(403, 'ACCOUNT_SUSPENDED');
    }

    const session = await this.createSession(user.id, meta);
    await this.logAudit({
      actorId: user.id,
      actorRole: user.role,
      action: 'AUTH_GOOGLE_LOGIN',
      resourceType: 'User',
      resourceId: user.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { role: user.role }
    });

    return { user: mapUser(user), ...session };
  }

  async createSession(
    userId: string,
    meta: { ipAddress?: string; userAgent?: string; mfaVerified?: boolean }
  ) {
    const rawSessionToken = this.crypto.randomToken(32);
    const tokenHash = await this.crypto.hashToken(rawSessionToken);
    const csrfToken = this.crypto.randomToken(24);
    const ttlHours = Math.max(1, Number.parseInt(this.env.SESSION_TTL_HOURS || '168', 10) || 168);
    const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000);

    const created = await this.db.insert<DbSessionRow>('sessions', {
      user_id: userId,
      token_hash: tokenHash,
      csrf_token: csrfToken,
      mfa_verified_at: meta.mfaVerified ? new Date().toISOString() : null,
      ip_address: meta.ipAddress ?? null,
      user_agent: meta.userAgent ? meta.userAgent.slice(0, 250) : null,
      expires_at: expiresAt.toISOString()
    });

    return {
      sessionId: created.id,
      rawSessionToken,
      csrfToken,
      expiresAt
    };
  }

  async resolveSession(rawSessionToken?: string): Promise<AuthenticatedContext | null> {
    if (!rawSessionToken) return null;
    const tokenHash = await this.crypto.hashToken(rawSessionToken);
    const session = await this.db.selectOne<DbSessionRow>('sessions', {
      token_hash: `eq.${tokenHash}`
    });
    if (!session || session.revoked_at) return null;

    const expIso = normalizeUtcIso(session.expires_at);
    if (!expIso || new Date(expIso).getTime() <= Date.now()) return null;

    const userRow = await this.db.selectOne<DbUserRow>('users', { id: `eq.${session.user_id}` });
    if (!userRow || userRow.status !== 'ACTIVE') return null;

    const reauthIso = normalizeUtcIso(session.reauth_until);
    return {
      user: mapUser(userRow),
      sessionId: session.id,
      csrfToken: session.csrf_token,
      mfaVerified: Boolean(session.mfa_verified_at),
      reauthValid: Boolean(reauthIso && new Date(reauthIso).getTime() > Date.now())
    };
  }

  async listUserSessions(userId: string) {
    const rows = await this.db.select<DbSessionRow>('sessions', {
      user_id: `eq.${userId}`,
      revoked_at: 'is.null',
      expires_at: `gt.${new Date().toISOString()}`,
      order: 'created_at.desc'
    });
    return rows.map(mapSession);
  }

  async setupSuperAdminMfa(auth: AuthenticatedContext) {
    if (auth.user.role !== 'SUPER_ADMIN') {
      throw new HttpError(403, 'SUPER_ADMIN_ONLY');
    }
    const secret = this.crypto.generateTotpSecret();
    const encrypted = await this.crypto.encrypt(secret);
    await this.db.update(
      'users',
      { id: `eq.${auth.user.id}` },
      { mfa_secret_encrypted: encrypted, updated_at: new Date().toISOString() }
    );
    await this.logAudit({
      actorId: auth.user.id,
      actorRole: auth.user.role,
      action: 'ADMIN_MFA_SETUP_INITIATED',
      resourceType: 'User',
      resourceId: auth.user.id
    });
    return {
      secret,
      otpauthUrl: this.crypto.buildTotpUri(secret, auth.user.email)
    };
  }

  async verifySuperAdminMfa(auth: AuthenticatedContext, code: string, markReauth: boolean) {
    if (auth.user.role !== 'SUPER_ADMIN') {
      throw new HttpError(403, 'SUPER_ADMIN_ONLY');
    }
    if (!auth.user.mfaSecretEncrypted) {
      throw new HttpError(400, 'MFA_NOT_ENROLLED');
    }
    const secret = await this.crypto.decrypt(auth.user.mfaSecretEncrypted);
    const valid = await this.crypto.verifyTotpCode(secret, code);
    if (!valid) {
      await this.logAudit({
        actorId: auth.user.id,
        actorRole: auth.user.role,
        action: 'ADMIN_MFA_FAILED',
        resourceType: 'Session',
        resourceId: auth.sessionId
      });
      throw new HttpError(401, 'INVALID_MFA_CODE');
    }

    const now = new Date();
    if (!auth.user.mfaEnabled) {
      await this.db.update(
        'users',
        { id: `eq.${auth.user.id}` },
        { mfa_enabled: true, updated_at: now.toISOString() }
      );
    }

    const sessionPatch: Record<string, unknown> = {
      mfa_verified_at: now.toISOString()
    };
    if (markReauth) {
      sessionPatch.reauth_until = new Date(now.getTime() + 5 * 60 * 1000).toISOString();
    }
    await this.db.update('sessions', { id: `eq.${auth.sessionId}` }, sessionPatch);

    await this.logAudit({
      actorId: auth.user.id,
      actorRole: auth.user.role,
      action: markReauth ? 'ADMIN_MFA_REAUTH_VERIFIED' : 'ADMIN_MFA_VERIFIED',
      resourceType: 'Session',
      resourceId: auth.sessionId
    });
  }

  async assertStepUpMfa(auth: AuthenticatedContext, inlineCode?: string): Promise<void> {
    if (auth.reauthValid) return;
    if (
      auth.user.role !== 'SUPER_ADMIN' ||
      !auth.user.mfaSecretEncrypted ||
      !auth.user.mfaEnabled
    ) {
      throw new HttpError(403, 'ADMIN_MFA_REQUIRED');
    }
    if (!inlineCode) {
      throw new HttpError(403, 'MFA_REAUTH_CODE_REQUIRED');
    }
    const secret = await this.crypto.decrypt(auth.user.mfaSecretEncrypted);
    const ok = await this.crypto.verifyTotpCode(secret, inlineCode);
    if (!ok) {
      throw new HttpError(403, 'INVALID_MFA_REAUTH_CODE');
    }
  }

  // ===== PAYMENT CONFIG & PUBLIC CATALOG =====
  async getOrCreatePaymentConfig() {
    let row = await this.db.selectOne<Record<string, unknown>>('payment_configs', {
      id: 'eq.default'
    });
    if (!row) {
      row = await this.db.insert<Record<string, unknown>>(
        'payment_configs',
        {
          id: 'default',
          bank_name: (this.env.BANK_NAME || '').trim(),
          bank_account_number: (this.env.BANK_ACCOUNT_NUMBER || '').trim(),
          bank_account_holder: (this.env.BANK_ACCOUNT_HOLDER || '').trim(),
          payment_qr_image: (this.env.PAYMENT_QR_IMAGE || '/images/payment-qr.png').trim(),
          payment_instructions:
            (this.env.PAYMENT_INSTRUCTIONS || '').trim() ||
            'Chuyển khoản đúng số tiền và nội dung chuyển khoản. Sau khi chuyển khoản bấm "Tôi đã chuyển khoản".',
          reservation_ttl_minutes:
            Number.parseInt(this.env.RESERVATION_TTL_MINUTES || '30', 10) || 30,
          updated_at: new Date().toISOString()
        },
        { onConflict: 'id' }
      );
    }
    return row;
  }

  private async hasStaticPaymentQrAsset(reqOrigin: string, assetPath: string): Promise<boolean> {
    if (!this.env.ASSETS) return false;
    try {
      const cleanPath = assetPath.startsWith('/') ? assetPath : `/${assetPath}`;
      const resp = await this.env.ASSETS.fetch(new URL(cleanPath, reqOrigin));
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      return resp.ok && ct.startsWith('image/');
    } catch {
      return false;
    }
  }

  async getPaymentConfigStatus(reqOrigin: string) {
    const cfg = await this.getOrCreatePaymentConfig();
    const uploadedPath = (cfg.uploaded_qr_path as string | null) ?? null;
    const staticQrPath = String(cfg.payment_qr_image || '/images/payment-qr.png');
    const hasUploadedQr = Boolean(uploadedPath && uploadedPath.startsWith('supabase:'));
    const hasStaticQr = !hasUploadedQr && (await this.hasStaticPaymentQrAsset(reqOrigin, staticQrPath));
    const qrFilePresent = hasUploadedQr || hasStaticQr;

    const bankName = String(cfg.bank_name || '');
    const bankAccountNumber = String(cfg.bank_account_number || '');
    const bankAccountHolder = String(cfg.bank_account_holder || '');
    const bankDetailsPresent = Boolean(
      bankName.trim() && bankAccountNumber.trim() && bankAccountHolder.trim()
    );
    const configured = qrFilePresent && bankDetailsPresent;

    return {
      configured,
      qrFilePresent,
      bankDetailsPresent,
      bankName,
      bankAccountNumber,
      bankAccountHolder,
      paymentInstructions: String(cfg.payment_instructions || ''),
      qrImageUrl: qrFilePresent ? '/api/payment-qr/current' : null,
      reservationTtlMinutes: Number(cfg.reservation_ttl_minutes ?? 30)
    };
  }

  async readCurrentQrImage(reqOrigin: string): Promise<{ bytes: Uint8Array; mimeType: string }> {
    const cfg = await this.getOrCreatePaymentConfig();
    const uploadedPath = (cfg.uploaded_qr_path as string | null) ?? null;
    if (uploadedPath && uploadedPath.startsWith('supabase:')) {
      const bytes = await this.db.readPrivateFile(uploadedPath);
      return {
        bytes,
        mimeType: String(cfg.uploaded_qr_mime || 'image/png')
      };
    }

    const staticPath = String(cfg.payment_qr_image || '/images/payment-qr.png');
    if (this.env.ASSETS) {
      const cleanPath = staticPath.startsWith('/') ? staticPath : `/${staticPath}`;
      const resp = await this.env.ASSETS.fetch(new URL(cleanPath, reqOrigin));
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (resp.ok && ct.startsWith('image/')) {
        return {
          bytes: new Uint8Array(await resp.arrayBuffer()),
          mimeType: ct.split(';')[0] || 'image/png'
        };
      }
    }

    throw new HttpError(404, 'PAYMENT_QR_NOT_CONFIGURED');
  }

  async getCatalog(reqOrigin: string) {
    const cached = await this.db.getEdgeCache<Record<string, unknown>>('catalog:v1');
    if (cached) return cached;

    const [productRows, stockGroups, paymentStatus] = await Promise.all([
      this.db.select('products', {
        is_active: 'eq.true',
        order: 'country.asc,sale_price_vnd.asc'
      }),
      this.db.rpc<
        Array<{ country: string; protocol: string; proxyType: string; count: number }>
      >('bp_public_stock_summary', { p_country: null }),
      this.getPaymentConfigStatus(reqOrigin)
    ]);

    const products = productRows.map(mapProduct);
    const stockMap = new Map<string, number>();
    const countryTotals = new Map<string, number>();
    for (const g of stockGroups || []) {
      const key = `${g.country}:${g.protocol}:${g.proxyType}`;
      stockMap.set(key, g.count);
      countryTotals.set(g.country, (countryTotals.get(g.country) ?? 0) + g.count);
    }

    const proxy6Counts = new Map<string, number>();
    const uniquePairs = new Set<string>();
    for (const p of products) {
      if (p.proxy6Enabled) uniquePairs.add(`${p.country}:${p.proxy6Version}`);
    }
    for (const pair of uniquePairs) {
      const [c, vStr] = pair.split(':');
      proxy6Counts.set(
        pair,
        await this.proxy6.getAvailableCount(c, Number.parseInt(vStr, 10) || 4)
      );
    }

    const enrichedProducts = products.map((p) => {
      const realStock = stockMap.get(`${p.country}:${p.protocol}:${p.proxyType}`) ?? 0;
      const p6Stock = p.proxy6Enabled
        ? (proxy6Counts.get(`${p.country}:${p.proxy6Version}`) ?? 0)
        : 0;
      const extraStock = p.proxy6Enabled ? p6Stock : p.manualStockCapacity;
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

    const activeCountries = new Set<string>(COUNTRY_CODES);
    for (const p of enrichedProducts) activeCountries.add(p.country.toUpperCase());
    for (const c of countryTotals.keys()) activeCountries.add(c.toUpperCase());

    const countries = Array.from(activeCountries).map((code) => {
      const meta = getCountryMetadata(code);
      const cProds = enrichedProducts.filter((p) => p.country === code);
      const minPriceVnd =
        cProds.length > 0 ? Math.min(...cProds.map((p) => p.salePriceVnd)) : null;
      return {
        ...meta,
        availableStock: countryTotals.get(code) ?? 0,
        minPriceVnd,
        productCount: cProds.length
      };
    });

    const result = {
      countries,
      products: enrichedProducts,
      checkoutEnabled: paymentStatus.configured,
      updatedAt: new Date().toISOString()
    };
    await this.db.setEdgeCache('catalog:v1', result, 10);
    return result;
  }

  async getCountryDetail(reqOrigin: string, rawCode: string) {
    const upper = rawCode.trim().toUpperCase();
    if (!isValidCountryCode(upper)) {
      throw new HttpError(404, 'COUNTRY_NOT_FOUND');
    }

    const cacheKey = `country:${upper}:v1`;
    const cached = await this.db.getEdgeCache<Record<string, unknown>>(cacheKey);
    if (cached) return cached;

    const [productRows, stockGroups, paymentStatus] = await Promise.all([
      this.db.select('products', {
        country: `eq.${upper}`,
        is_active: 'eq.true',
        order: 'sale_price_vnd.asc'
      }),
      this.db.rpc<
        Array<{ country: string; protocol: string; proxyType: string; count: number }>
      >('bp_public_stock_summary', { p_country: upper }),
      this.getPaymentConfigStatus(reqOrigin)
    ]);

    if (
      productRows.length === 0 &&
      (!stockGroups || stockGroups.length === 0) &&
      !(COUNTRY_CODES as readonly string[]).includes(upper)
    ) {
      throw new HttpError(404, 'COUNTRY_NOT_FOUND');
    }

    const products = productRows.map(mapProduct);
    const stockMap = new Map<string, number>();
    let totalStock = 0;
    for (const g of stockGroups || []) {
      stockMap.set(`${g.protocol}:${g.proxyType}`, g.count);
      totalStock += g.count;
    }

    const proxy6Counts = new Map<number, number>();
    const versions = new Set<number>();
    for (const p of products) {
      if (p.proxy6Enabled) versions.add(p.proxy6Version);
    }
    for (const v of versions) {
      proxy6Counts.set(v, await this.proxy6.getAvailableCount(upper, v));
    }

    const enrichedProducts = products.map((p) => {
      const realStock = stockMap.get(`${p.protocol}:${p.proxyType}`) ?? 0;
      const extraStock = p.proxy6Enabled
        ? (proxy6Counts.get(p.proxy6Version) ?? 0)
        : p.manualStockCapacity;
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

    const result = {
      country: {
        ...getCountryMetadata(upper),
        availableStock: totalStock
      },
      products: enrichedProducts,
      checkoutEnabled: paymentStatus.configured
    };
    await this.db.setEdgeCache(cacheKey, result, 10);
    return result;
  }

  async checkReadiness() {
    let dbOk = false;
    try {
      await this.db.select('payment_configs', { select: 'id', limit: '1' });
      dbOk = true;
    } catch {
      dbOk = false;
    }
    return {
      status: dbOk ? 'ok' : 'degraded',
      database: dbOk ? 'up' : 'down',
      redis: 'edge-native',
      uptimeSeconds: 0,
      timestamp: new Date().toISOString()
    };
  }

  // ===== CUSTOMER ORDER CREATION & FULFILLMENT =====
  async createCustomerOrder(
    reqOrigin: string,
    userId: string,
    input: {
      productId?: string;
      country: string;
      protocol: ProxyProtocol;
      proxyType: ProxyType;
      quantity: number;
      idempotencyKey?: string;
    },
    meta: { ipAddress: string; userAgent: string }
  ) {
    const paymentStatus = await this.getPaymentConfigStatus(reqOrigin);
    if (!paymentStatus.configured) {
      throw new HttpError(
        409,
        'PAYMENT_QR_NOT_CONFIGURED: Hệ thống chưa cấu hình ảnh mã QR thanh toán thật. Vui lòng liên hệ quản trị viên.'
      );
    }

    const inputCountry = input.country.trim().toUpperCase();
    const productRow = input.productId
      ? await this.db.selectOne<Record<string, unknown>>('products', {
          id: `eq.${input.productId}`
        })
      : await this.db.selectOne<Record<string, unknown>>('products', {
          country: `eq.${inputCountry}`,
          protocol: `eq.${input.protocol}`,
          proxy_type: `eq.${input.proxyType}`,
          is_active: 'eq.true',
          order: 'sale_price_vnd.asc'
        });

    if (input.productId && (!productRow || !productRow.is_active)) {
      throw new HttpError(404, 'PRODUCT_NOT_FOUND');
    }

    const product = productRow ? mapProduct(productRow) : null;
    const country = (product ? product.country : inputCountry).toUpperCase();
    const protocol = (product ? product.protocol : input.protocol) as ProxyProtocol;
    const proxyType = (product ? product.proxyType : input.proxyType) as ProxyType;

    let proxy6Available = 0;
    if (product?.proxy6Enabled) {
      proxy6Available = await this.proxy6.getAvailableCount(country, product.proxy6Version);
    }

    const now = new Date();
    const ttlMinutes = paymentStatus.reservationTtlMinutes;
    const reservationExpiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000);
    const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '');
    const suffix = randomOrderSuffix();
    const orderCode = `HP-${dateStamp}-${suffix}`;
    const transferContent = `HP${dateStamp.slice(2)}${suffix}`;

    const paymentSnapshot = {
      bankName: paymentStatus.bankName,
      bankAccountNumber: paymentStatus.bankAccountNumber,
      bankAccountHolder: paymentStatus.bankAccountHolder,
      qrImageUrl: paymentStatus.qrImageUrl,
      paymentInstructions: paymentStatus.paymentInstructions,
      transferContent,
      capturedAt: now.toISOString()
    };

    const createdRaw = await this.db.rpc<Record<string, unknown>>('bp_create_order', {
      p_customer_id: userId,
      p_product_id: product?.id ?? null,
      p_country: country,
      p_protocol: protocol,
      p_proxy_type: proxyType,
      p_quantity: input.quantity,
      p_order_code: orderCode,
      p_transfer_content: transferContent,
      p_reservation_expires_at: reservationExpiresAt.toISOString(),
      p_payment_snapshot: paymentSnapshot,
      p_idempotency_key: input.idempotencyKey ?? null,
      p_proxy6_available: proxy6Available
    });

    const mapped = mapOrder(createdRaw);
    await this.db.invalidatePublicCatalogCache();
    await this.logAudit({
      actorId: userId,
      actorRole: 'CUSTOMER',
      action: 'ORDER_CREATED',
      resourceType: 'Order',
      resourceId: mapped.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: {
        orderCode: mapped.orderCode,
        country: mapped.country,
        quantity: mapped.quantity,
        fulfillmentMode: mapped.fulfillmentMode,
        totalAmountVnd: mapped.totalAmountVnd
      }
    });

    return mapped;
  }

  /**
   * Executes atomic order delivery for PROXY6 (live supplier purchase + AES-256-GCM encryption)
   * or INVENTORY (reserved DB proxy delivery).
   */
  async processOrderDelivery(
    orderId: string,
    actorId: string
  ): Promise<{ deliveredCount: number; alreadyCompleted: boolean }> {
    const orderRow = await this.db.selectOne<Record<string, unknown>>('orders', {
      id: `eq.${orderId}`
    });
    if (!orderRow) throw new HttpError(404, 'ORDER_NOT_FOUND');

    const status = String(orderRow.status);
    if (status === 'COMPLETED') {
      return { deliveredCount: 0, alreadyCompleted: true };
    }
    if (status !== 'DELIVERING' && status !== 'PAID') {
      throw new HttpError(409, `INVALID_ORDER_STATE_FOR_DELIVERY:${status}`);
    }

    const fulfillmentMode = String(orderRow.fulfillment_mode || 'INVENTORY');
    if (fulfillmentMode === 'PROXY6') {
      let periodDays = 30;
      let fallbackVersion = 4;
      if (orderRow.product_id) {
        const prod = await this.db.selectOne<Record<string, unknown>>('products', {
          id: `eq.${String(orderRow.product_id)}`
        });
        if (prod) {
          periodDays = Number(prod.duration_days ?? 30);
          fallbackVersion = Number(prod.proxy6_version ?? 4);
        }
      }
      const version = Number(orderRow.proxy6_version ?? fallbackVersion);
      const orderCode = String(orderRow.order_code);

      let buyResult;
      try {
        buyResult = await this.proxy6.buyForOrder({
          orderCode,
          country: String(orderRow.country),
          count: Number(orderRow.quantity),
          periodDays,
          version,
          protocol: String(orderRow.protocol) as ProxyProtocol
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'PROXY6_DELIVERY_FAILED';
        await this.db.update(
          'orders',
          { id: `eq.${orderId}`, status: 'eq.DELIVERING' },
          {
            status: 'PAID',
            fulfillment_error: errMsg.slice(0, 500),
            updated_at: new Date().toISOString()
          }
        );
        await this.db.update(
          'outbox_events',
          { idempotency_key: `eq.deliver-${orderId}` },
          {
            status: 'FAILED',
            last_error: errMsg.slice(0, 300)
          }
        );
        await this.logAudit({
          actorId,
          actorRole: 'SUPER_ADMIN',
          action: 'PROXY6_DELIVERY_FAILED',
          resourceType: 'Order',
          resourceId: orderId,
          metadata: { orderCode, error: errMsg.slice(0, 300) }
        });
        throw err;
      }

      const fallbackExpiry = new Date(
        Date.now() + periodDays * 24 * 60 * 60 * 1000
      ).toISOString();
      const encryptedItems = await Promise.all(
        buyResult.items.map(async (it) => ({
          host: it.host,
          port: it.port,
          ipVersion: it.ipVersion,
          usernameEncrypted: await this.crypto.encrypt(it.username),
          passwordEncrypted: await this.crypto.encrypt(it.password),
          credentialFingerprint: await this.crypto.credentialFingerprint(
            it.host,
            it.port,
            it.username,
            it.password
          ),
          proxy6ProxyId: it.proxy6Id,
          expiresAt: it.expiresAt ?? fallbackExpiry
        }))
      );

      const outcome = await this.db.rpc<{
        deliveredCount: number;
        alreadyCompleted: boolean;
        customerId: string;
        orderCode: string;
      }>('bp_complete_proxy6_order', {
        p_order_id: orderId,
        p_proxy6_order_id: buyResult.proxy6OrderId,
        p_items: encryptedItems,
        p_override_unit_cost: null
      });

      if (!outcome.alreadyCompleted) {
        await this.db.invalidatePublicCatalogCache();
        await this.logAudit({
          actorId,
          actorRole: 'SUPER_ADMIN',
          action: 'PROXY6_ORDER_DELIVERED',
          resourceType: 'Order',
          resourceId: orderId,
          metadata: {
            orderCode: outcome.orderCode,
            deliveredCount: outcome.deliveredCount,
            proxy6OrderId: buyResult.proxy6OrderId,
            proxy6Cost: buyResult.price,
            proxy6Currency: buyResult.currency
          }
        });
      }

      return {
        deliveredCount: outcome.deliveredCount,
        alreadyCompleted: outcome.alreadyCompleted
      };
    }

    const invOutcome = await this.db.rpc<{
      deliveredCount: number;
      alreadyCompleted: boolean;
      customerId: string;
      orderCode: string;
    }>('bp_deliver_inventory_order', { p_order_id: orderId });

    if (!invOutcome.alreadyCompleted) {
      await this.db.invalidatePublicCatalogCache();
      await this.logAudit({
        actorId,
        actorRole: 'SUPER_ADMIN',
        action: 'ORDER_DELIVERED',
        resourceType: 'Order',
        resourceId: orderId,
        metadata: {
          orderCode: invOutcome.orderCode,
          deliveredCount: invOutcome.deliveredCount
        }
      });
    }

    return {
      deliveredCount: invOutcome.deliveredCount,
      alreadyCompleted: invOutcome.alreadyCompleted
    };
  }

  /**
   * Processes a TXT inventory import batch stored in Supabase Private Storage.
   */
  async processInventoryImport(batchId: string): Promise<void> {
    const batch = await this.db.selectOne<Record<string, unknown>>('import_batches', {
      id: `eq.${batchId}`
    });
    if (!batch || batch.status === 'COMPLETED') return;

    await this.db.update(
      'import_batches',
      { id: `eq.${batchId}` },
      { status: 'PROCESSING' }
    );

    try {
      const bytes = await this.db.readPrivateFile(String(batch.stored_file_path));
      const text = new TextDecoder().decode(bytes);
      const lines = text.split(/\r?\n/);

      let totalLines = 0;
      let validLines = 0;
      let invalidCount = 0;
      let duplicateCount = 0;
      let importedCount = 0;
      const seenFingerprints = new Set<string>();
      const errorSamples: Array<{ line: number; reason: string }> = [];

      let chunk: Array<Record<string, unknown>> = [];
      const nowIso = new Date().toISOString();

      const flushChunk = async () => {
        if (chunk.length === 0) return;
        const toInsert = chunk;
        chunk = [];
        const count = await this.db.insertMany('proxy_items', toInsert, {
          onConflict: 'credential_fingerprint',
          ignoreDuplicates: true
        });
        importedCount += count;
        duplicateCount += toInsert.length - count;
      };

      for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (!raw.trim()) continue;
        totalLines++;

        const parsed = parseProxyLine(raw, i + 1);
        if (!parsed.ok) {
          invalidCount++;
          if (errorSamples.length < 50) {
            errorSamples.push({ line: parsed.lineNumber, reason: parsed.error });
          }
          continue;
        }

        validLines++;
        const { host, port, ipVersion, username, password } = parsed.data;
        const fp = await this.crypto.credentialFingerprint(host, port, username, password);
        if (seenFingerprints.has(fp)) {
          duplicateCount++;
          continue;
        }
        seenFingerprints.add(fp);

        chunk.push({
          country: String(batch.country),
          host,
          port,
          ip_version: ipVersion,
          username_encrypted: await this.crypto.encrypt(username),
          password_encrypted: await this.crypto.encrypt(password),
          credential_fingerprint: fp,
          protocol: String(batch.protocol),
          proxy_type: String(batch.proxy_type),
          cost_price_vnd: Number(batch.cost_price_vnd),
          sale_price_vnd: Number(batch.sale_price_vnd),
          status: 'AVAILABLE',
          import_batch_id: String(batch.id),
          expires_at: batch.expires_at ?? null,
          created_at: nowIso,
          updated_at: nowIso
        });

        if (chunk.length >= 250) {
          await flushChunk();
        }
      }

      await flushChunk();

      await this.db.update(
        'import_batches',
        { id: `eq.${batchId}` },
        {
          status: 'COMPLETED',
          total_lines: totalLines,
          valid_lines: validLines,
          imported_count: importedCount,
          duplicate_count: duplicateCount,
          invalid_count: invalidCount,
          error_summary: errorSamples,
          completed_at: new Date().toISOString()
        }
      );

      await this.db.invalidatePublicCatalogCache();
      await this.logAudit({
        actorId: String(batch.uploaded_by_id),
        actorRole: 'SUPER_ADMIN',
        action: 'INVENTORY_IMPORT_COMPLETED',
        resourceType: 'ImportBatch',
        resourceId: String(batch.id),
        metadata: {
          country: batch.country,
          totalLines,
          importedCount,
          duplicateCount,
          invalidCount
        }
      });
    } catch (err) {
      await this.db.update(
        'import_batches',
        { id: `eq.${batchId}` },
        {
          status: 'FAILED',
          error_summary: [
            { line: 0, reason: err instanceof Error ? err.message : 'IMPORT_ERROR' }
          ],
          completed_at: new Date().toISOString()
        }
      );
      throw err;
    }
  }

  async processReportExport(exportJobId: string): Promise<Record<string, unknown> | null> {
    const job = await this.db.selectOne<Record<string, unknown>>('export_jobs', {
      id: `eq.${exportJobId}`
    });
    if (!job || job.status === 'COMPLETED') return job ? mapExportJob(job) : null;

    await this.db.update('export_jobs', { id: `eq.${exportJobId}` }, { status: 'PROCESSING' });
    try {
      const orders = await this.db.select<Record<string, unknown>>('orders', {
        status: 'eq.COMPLETED',
        order: 'delivered_at.desc',
        limit: '5000'
      });

      const customerIds = orders.map((o) => String(o.customer_id));
      const customers =
        customerIds.length > 0
          ? await this.db.select<DbUserRow>('users', {
              id: formatPostgrestIn(customerIds),
              select: 'id,email,full_name'
            })
          : [];
      const customerMap = new Map(customers.map((u) => [u.id, u]));

      const header =
        'OrderCode,Country,Protocol,Type,Quantity,RevenueVND,CostVND,GrossProfitVND,CustomerEmail,DeliveredAt';
      const lines = orders.map((o) => {
        const rev = Number(o.total_amount_vnd ?? 0);
        const cost = Number(o.total_cost_vnd ?? 0);
        const email = customerMap.get(String(o.customer_id))?.email ?? '';
        const deliveredIso = normalizeUtcIso(o.delivered_at as string | null) ?? '';
        return [
          String(o.order_code),
          String(o.country),
          String(o.protocol),
          String(o.proxy_type),
          Number(o.quantity),
          rev,
          cost,
          rev - cost,
          `"${email.replace(/"/g, '""')}"`,
          deliveredIso
        ].join(',');
      });

      const relPath = await this.db.saveExportFile(
        [header, ...lines].join('\n'),
        'revenue_report',
        'csv'
      );

      const updated = await this.db.update(
        'export_jobs',
        { id: `eq.${exportJobId}` },
        {
          status: 'COMPLETED',
          file_path: relPath,
          completed_at: new Date().toISOString()
        }
      );
      return updated[0] ? mapExportJob(updated[0]) : null;
    } catch (err) {
      await this.db.update(
        'export_jobs',
        { id: `eq.${exportJobId}` },
        {
          status: 'FAILED',
          error_message: err instanceof Error ? err.message : 'EXPORT_FAILED',
          completed_at: new Date().toISOString()
        }
      );
      throw err;
    }
  }

  async exportOwnedProxiesTxt(userId: string, countryFilter?: string): Promise<string> {
    const query: Record<string, string> = {
      owner_id: `eq.${userId}`,
      status: 'eq.DELIVERED',
      order: 'delivered_at.desc',
      limit: '2000'
    };
    if (countryFilter) {
      query.country = `eq.${countryFilter.trim().toUpperCase()}`;
    }
    const items = await this.db.select<Record<string, unknown>>('proxy_items', query);
    const lines = await Promise.all(
      items.map(async (item) =>
        formatProxyLine({
          host: String(item.host),
          port: Number(item.port),
          ipVersion: Number(item.ip_version ?? 4),
          username: await this.crypto.decrypt(String(item.username_encrypted)),
          password: await this.crypto.decrypt(String(item.password_encrypted))
        })
      )
    );
    return lines.join('\n');
  }

  /**
   * Cloudflare Cron Trigger (every 2 minutes):
   * 1. Sweeps expired 30-min reservations (`PENDING_PAYMENT -> EXPIRED`) & expired proxies.
   * 2. Completes any pending TXT import batches, CSV export jobs, or `DELIVERING` orders.
   */
  async runScheduledMaintenance(): Promise<{
    expiredOrders: number;
    expiredProxies: number;
    retriedDeliveries: number;
    processedImports: number;
  }> {
    const sweep = await this.db.rpc<{ expiredOrders: number; expiredProxies: number }>(
      'bp_sweep_expired'
    );
    if (sweep.expiredOrders > 0 || sweep.expiredProxies > 0) {
      await this.db.invalidatePublicCatalogCache();
    }

    let retriedDeliveries = 0;
    const deliveringOrders = await this.db.select<Record<string, unknown>>('orders', {
      status: 'eq.DELIVERING',
      order: 'updated_at.asc',
      limit: '5'
    });
    for (const ord of deliveringOrders) {
      try {
        await this.processOrderDelivery(String(ord.id), 'cron-worker');
        retriedDeliveries++;
      } catch {
        // Error recorded on order.fulfillment_error
      }
    }

    let processedImports = 0;
    const pendingImports = await this.db.select<Record<string, unknown>>('import_batches', {
      status: 'eq.PENDING',
      order: 'created_at.asc',
      limit: '2'
    });
    for (const b of pendingImports) {
      try {
        await this.processInventoryImport(String(b.id));
        processedImports++;
      } catch {
        // Error recorded on import_batches
      }
    }

    const pendingExports = await this.db.select<Record<string, unknown>>('export_jobs', {
      status: 'eq.PENDING',
      order: 'created_at.asc',
      limit: '3'
    });
    for (const j of pendingExports) {
      await this.processReportExport(String(j.id)).catch(() => null);
    }

    return {
      expiredOrders: sweep.expiredOrders,
      expiredProxies: sweep.expiredProxies,
      retriedDeliveries,
      processedImports
    };
  }
}
