import { COUNTRY_CODES, isValidCountryCode, parseProxyLine } from '@hanaproxy/shared';
import { z } from 'zod';
import { toArrayBuffer } from './crypto';
import {
  applySecurityHeaders,
  CSRF_COOKIE_NAME,
  EdgeRouter,
  isMultipartRequest,
  jsonResponse,
  parseCookies,
  readJsonBody,
  redirectResponse,
  RouteContext,
  SESSION_COOKIE_NAME,
  serializeCookie
} from './http';
import {
  mapAuditLog,
  mapExportJob,
  mapImportBatch,
  mapNotification,
  mapOrder,
  mapPaymentSubmission,
  mapProduct,
  mapProxyItemAdmin,
  mapSupportMessage,
  mapSupportTicket,
  mapUser,
  normalizeUtcIso
} from './mappers';
import { EdgeAppServices } from './services';
import { formatPostgrestIn } from './supabase';
import {
  AuthenticatedContext,
  DbUserRow,
  EdgeEnv,
  ExecutionContextLike,
  HttpError,
  ProxyProtocol,
  ProxyStatus,
  ProxyType,
  ScheduledControllerLike,
  TicketStatus
} from './types';

// ===== ZOD VALIDATION SCHEMAS =====
const contactSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  subject: z.string().trim().min(3).max(200),
  message: z.string().trim().min(10).max(4000)
});

const mfaCodeSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Mã xác thực phải gồm 6 chữ số')
});

const iso2Schema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .refine((v) => /^[A-Z]{2}$/.test(v), 'INVALID_COUNTRY');

const createOrderSchema = z.object({
  productId: z.string().min(1).optional(),
  country: iso2Schema,
  protocol: z.enum(['HTTP', 'HTTPS', 'SOCKS5']).default('HTTP'),
  proxyType: z.enum(['DATACENTER', 'ISP', 'RESIDENTIAL', 'MOBILE']).default('DATACENTER'),
  quantity: z.number().int().min(1).max(500)
});

const ticketSchema = z.object({
  subject: z.string().trim().min(3).max(200),
  message: z.string().trim().min(5).max(4000),
  category: z.string().trim().max(40).optional(),
  orderCode: z.string().trim().max(40).optional()
});

const replySchema = z.object({
  body: z.string().trim().min(2).max(4000)
});

const createProductSchema = z.object({
  country: iso2Schema,
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().regex(/^[a-z0-9-]+$/).min(2).max(80),
  protocol: z.enum(['HTTP', 'HTTPS', 'SOCKS5']),
  proxyType: z.enum(['DATACENTER', 'ISP', 'RESIDENTIAL', 'MOBILE']),
  durationDays: z.number().int().min(1).max(365),
  costPriceVnd: z.number().int().min(0),
  salePriceVnd: z.number().int().min(1000),
  manualStockCapacity: z.number().int().min(0).max(100000).optional(),
  proxy6Enabled: z.boolean().optional(),
  proxy6Version: z.union([z.literal(3), z.literal(4), z.literal(6)]).optional(),
  description: z.string().trim().min(5).max(1000),
  features: z.array(z.string().trim().min(1).max(120)).optional(),
  isActive: z.boolean().optional()
});

const updateProductSchema = createProductSchema.omit({ slug: true }).partial();

const updateInventorySchema = z.object({
  status: z.enum(['AVAILABLE', 'RESERVED', 'DELIVERED', 'EXPIRED', 'DISABLED']).optional(),
  costPriceVnd: z.number().int().min(0).optional(),
  salePriceVnd: z.number().int().min(1000).optional()
});

const confirmDeliverySchema = z.object({
  proxyLines: z.string().max(2_000_000).optional(),
  costPriceVnd: z.number().int().min(0).optional(),
  expiresAt: z.string().trim().optional()
});

const paymentSettingsSchema = z.object({
  bankName: z.string().trim().min(2).max(120),
  bankAccountNumber: z.string().trim().min(4).max(60),
  bankAccountHolder: z.string().trim().min(2).max(120),
  paymentInstructions: z.string().trim().min(5).max(1000),
  reservationTtlMinutes: z.number().int().min(5).max(180),
  mfaCode: z.string().trim().optional()
});

const proxy6KeySchema = z.object({
  apiKey: z.string().trim().max(200),
  mfaCode: z.string().trim().optional()
});

const customerStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED'])
});

// ===== AUTH & SECURITY HELPERS =====
function buildSessionCookies(
  svc: EdgeAppServices,
  reqUrl: URL,
  rawSessionToken: string,
  csrfToken: string,
  expiresAt: Date
): string[] {
  const secure = svc.isCookieSecure(reqUrl);
  return [
    serializeCookie(SESSION_COOKIE_NAME, rawSessionToken, {
      httpOnly: true,
      secure,
      sameSite: 'Lax',
      path: '/',
      expires: expiresAt
    }),
    serializeCookie(CSRF_COOKIE_NAME, csrfToken, {
      httpOnly: false,
      secure,
      sameSite: 'Lax',
      path: '/',
      expires: expiresAt
    })
  ];
}

function buildClearedCookies(svc: EdgeAppServices, reqUrl: URL): string[] {
  const secure = svc.isCookieSecure(reqUrl);
  return [
    serializeCookie(SESSION_COOKIE_NAME, '', {
      httpOnly: true,
      secure,
      sameSite: 'Lax',
      path: '/',
      maxAge: 0
    }),
    serializeCookie(CSRF_COOKIE_NAME, '', {
      httpOnly: false,
      secure,
      sameSite: 'Lax',
      path: '/',
      maxAge: 0
    })
  ];
}

async function requireAuth(
  c: RouteContext,
  svc: EdgeAppServices,
  opts?: { csrf?: boolean; adminMfa?: boolean }
): Promise<AuthenticatedContext> {
  const auth = await svc.resolveSession(c.cookies[SESSION_COOKIE_NAME]);
  if (!auth) {
    throw new HttpError(401, 'UNAUTHORIZED: Phiên đăng nhập không hợp lệ hoặc đã hết hạn.');
  }

  const method = c.req.method.toUpperCase();
  const isMutation = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
  if ((opts?.csrf ?? isMutation) && isMutation) {
    const headerToken = (c.req.headers.get('x-csrf-token') || '').trim();
    const cookieToken = (c.cookies[CSRF_COOKIE_NAME] || '').trim();
    if (
      !headerToken ||
      !cookieToken ||
      !svc.crypto.timingSafeEqual(headerToken, auth.csrfToken) ||
      !svc.crypto.timingSafeEqual(cookieToken, auth.csrfToken)
    ) {
      throw new HttpError(403, 'CSRF_VALIDATION_FAILED: Token bảo vệ CSRF không hợp lệ.');
    }
  }

  if (opts?.adminMfa) {
    if (auth.user.role !== 'SUPER_ADMIN') {
      throw new HttpError(403, 'FORBIDDEN: Chỉ Super Admin mới có quyền truy cập khu vực này.');
    }
    if (!auth.mfaVerified) {
      throw new HttpError(
        403,
        'ADMIN_MFA_REQUIRED: Super Admin phải hoàn tất xác thực MFA trước khi truy cập.'
      );
    }
  }

  c.auth = auth;
  return auth;
}

// ===== ROUTER DEFINITION =====
const router = new EdgeRouter();

// --- PUBLIC ROUTES ---
router.get('/api/health', () =>
  jsonResponse({
    status: 'ok',
    service: 'buyproxy-cloudflare-worker',
    runtime: 'cloudflare-edge',
    timestamp: new Date().toISOString()
  })
);

router.get('/api/ready', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const res = await svc.checkReadiness();
  return jsonResponse(res, res.status === 'ok' ? 200 : 503);
});

router.get('/api/public/catalog', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const data = await svc.getCatalog(c.url.origin);
  return jsonResponse(data, 200, {
    'Cache-Control': 'public, max-age=10, stale-while-revalidate=15'
  });
});

router.get('/api/public/countries/:code', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const data = await svc.getCountryDetail(c.url.origin, c.params.code);
  return jsonResponse(data, 200, {
    'Cache-Control': 'public, max-age=10, stale-while-revalidate=15'
  });
});

router.get('/api/public/payment-status', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const st = await svc.getPaymentConfigStatus(c.url.origin);
  return jsonResponse({
    configured: st.configured,
    qrFilePresent: st.qrFilePresent,
    bankDetailsPresent: st.bankDetailsPresent,
    reservationTtlMinutes: st.reservationTtlMinutes
  });
});

router.get('/api/payment-qr/current', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const { bytes, mimeType } = await svc.readCurrentQrImage(c.url.origin);
  const headers = new Headers({
    'Content-Type': mimeType,
    'Cache-Control': 'no-cache'
  });
  applySecurityHeaders(headers, false);
  return new Response(toArrayBuffer(bytes), { status: 200, headers });
});

router.post('/api/public/contact', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await svc.enforceRateLimit('public-contact', c.ipAddress, 5, 300);
  const body = await readJsonBody(c.req);
  const parsed = contactSchema.safeParse(body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? 'INVALID_CONTACT_INPUT');
  }
  const nowIso = new Date().toISOString();
  const ticket = await svc.db.insert<Record<string, unknown>>('support_tickets', {
    email: parsed.data.email.toLowerCase(),
    full_name: parsed.data.fullName,
    subject: parsed.data.subject,
    category: 'CONTACT',
    status: 'OPEN',
    created_at: nowIso,
    updated_at: nowIso
  });
  await svc.db.insert('support_messages', {
    ticket_id: String(ticket.id),
    sender_role: 'GUEST',
    body: parsed.data.message,
    created_at: nowIso
  });
  return jsonResponse({
    ok: true,
    ticket: {
      id: String(ticket.id),
      subject: String(ticket.subject),
      status: String(ticket.status),
      createdAt: normalizeUtcIso(ticket.created_at as string)
    }
  });
});

// --- AUTH ROUTES ---
router.get('/api/auth/providers', (c) => {
  const googleEnabled = Boolean(
    (c.env.GOOGLE_CLIENT_ID || '').trim() && (c.env.GOOGLE_CLIENT_SECRET || '').trim()
  );
  return jsonResponse({
    googleEnabled,
    scopes: ['openid', 'email', 'profile'],
    appEnv: c.env.APP_ENV || 'production'
  });
});

router.get('/api/auth/google/start', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await svc.enforceRateLimit('oauth-start', c.ipAddress, 30, 60);
  const redirectParam = c.url.searchParams.get('redirect') || undefined;
  const authUrl = await svc.createGoogleAuthorizationUrl(c.url, redirectParam);
  return redirectResponse(authUrl);
});

router.get('/api/auth/google/callback', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const appOrigin = svc.getAppOrigin(c.url);
  await svc.enforceRateLimit('oauth-callback', c.ipAddress, 30, 60);

  const oauthError = c.url.searchParams.get('error');
  if (oauthError) {
    return redirectResponse(`${appOrigin}/login?error=${encodeURIComponent(oauthError)}`);
  }

  try {
    const code = c.url.searchParams.get('code') || '';
    const state = c.url.searchParams.get('state') || '';
    const { identity, redirectTo } = await svc.verifyGoogleCallback(c.url, code, state);
    const result = await svc.signInWithVerifiedGoogleIdentity(identity, {
      ipAddress: c.ipAddress,
      userAgent: c.userAgent
    });
    const cookies = buildSessionCookies(
      svc,
      c.url,
      result.rawSessionToken,
      result.csrfToken,
      result.expiresAt
    );

    if (result.user.role === 'SUPER_ADMIN') {
      const dest = redirectTo.startsWith('/admin') ? redirectTo : '/admin/dashboard';
      return redirectResponse(
        `${appOrigin}/login?mfa=required&next=${encodeURIComponent(dest)}`,
        cookies
      );
    }

    const customerDest = redirectTo.startsWith('/customer') ? redirectTo : '/customer/dashboard';
    return redirectResponse(`${appOrigin}${customerDest}`, cookies);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'OAUTH_FAILED';
    return redirectResponse(`${appOrigin}/login?error=${encodeURIComponent(msg)}`);
  }
});

router.get('/api/auth/me', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc);
  return jsonResponse({
    user: {
      id: auth.user.id,
      email: auth.user.email,
      emailVerified: auth.user.emailVerified,
      fullName: auth.user.fullName,
      avatarUrl: auth.user.avatarUrl,
      role: auth.user.role,
      status: auth.user.status,
      mfaEnabled: auth.user.mfaEnabled,
      createdAt: auth.user.createdAt,
      lastLoginAt: auth.user.lastLoginAt
    },
    session: {
      id: auth.sessionId,
      csrfToken: auth.csrfToken,
      mfaVerified: auth.mfaVerified,
      reauthValid: auth.reauthValid
    }
  });
});

router.post('/api/auth/logout', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { csrf: true });
  await svc.db.update(
    'sessions',
    { id: `eq.${auth.sessionId}`, user_id: `eq.${auth.user.id}` },
    { revoked_at: new Date().toISOString() }
  );
  return jsonResponse({ ok: true }, 200, undefined, buildClearedCookies(svc, c.url));
});

router.get('/api/auth/sessions', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc);
  const sessions = await svc.listUserSessions(auth.user.id);
  return jsonResponse({
    currentSessionId: auth.sessionId,
    sessions
  });
});

router.delete('/api/auth/sessions/:id', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { csrf: true });
  await svc.db.update(
    'sessions',
    { id: `eq.${c.params.id}`, user_id: `eq.${auth.user.id}`, revoked_at: 'is.null' },
    { revoked_at: new Date().toISOString() }
  );
  return jsonResponse({ ok: true });
});

router.post('/api/auth/sessions/revoke-others', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { csrf: true });
  const updated = await svc.db.update(
    'sessions',
    {
      user_id: `eq.${auth.user.id}`,
      id: `neq.${auth.sessionId}`,
      revoked_at: 'is.null'
    },
    { revoked_at: new Date().toISOString() }
  );
  return jsonResponse({ ok: true, revokedCount: updated.length });
});

router.post('/api/auth/mfa/setup', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { csrf: true });
  return jsonResponse(await svc.setupSuperAdminMfa(auth));
});

router.post('/api/auth/mfa/verify', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { csrf: true });
  await svc.enforceRateLimit('mfa-verify', auth.user.id, 10, 300);
  const parsed = mfaCodeSchema.safeParse(await readJsonBody(c.req));
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? 'INVALID_MFA_CODE');
  }
  await svc.verifySuperAdminMfa(auth, parsed.data.code, false);
  return jsonResponse({ ok: true, mfaVerified: true });
});

router.post('/api/auth/mfa/reauth', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { csrf: true });
  await svc.enforceRateLimit('mfa-reauth', auth.user.id, 10, 300);
  const parsed = mfaCodeSchema.safeParse(await readJsonBody(c.req));
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? 'INVALID_MFA_CODE');
  }
  await svc.verifySuperAdminMfa(auth, parsed.data.code, true);
  return jsonResponse({ ok: true, reauthValid: true });
});

router.post('/api/auth/test-session', async (c) => {
  if ((c.env.APP_ENV || 'production') === 'production' || !c.env.TEST_AUTH_SECRET) {
    throw new HttpError(404, 'NOT_FOUND');
  }
  const svc = new EdgeAppServices(c.env);
  const secret = c.req.headers.get('x-test-auth-secret') || '';
  if (!secret || !svc.crypto.timingSafeEqual(secret, c.env.TEST_AUTH_SECRET)) {
    throw new HttpError(401, 'INVALID_TEST_SECRET');
  }
  const body = await readJsonBody<{
    email?: string;
    fullName?: string;
    googleSub?: string;
    role?: 'CUSTOMER' | 'SUPER_ADMIN';
    mfaVerified?: boolean;
  }>(c.req);
  const email = (body.email || '').trim().toLowerCase();
  if (!email) throw new HttpError(400, 'EMAIL_REQUIRED');

  const nowIso = new Date().toISOString();
  let user = await svc.db.selectOne<DbUserRow>('users', { email: `eq.${email}` });
  if (!user) {
    user = await svc.db.insert<DbUserRow>('users', {
      email,
      google_sub: body.googleSub || `test-sub-${email}`,
      email_verified: true,
      full_name: body.fullName || email.split('@')[0],
      role: body.role === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'CUSTOMER',
      status: 'ACTIVE',
      last_login_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso
    });
  }
  const session = await svc.createSession(user.id, {
    ipAddress: c.ipAddress,
    userAgent: c.userAgent,
    mfaVerified: Boolean(body.mfaVerified)
  });
  return jsonResponse(
    {
      user: { id: user.id, email: user.email, role: user.role },
      csrfToken: session.csrfToken,
      sessionId: session.sessionId
    },
    200,
    undefined,
    buildSessionCookies(svc, c.url, session.rawSessionToken, session.csrfToken, session.expiresAt)
  );
});

// --- CUSTOMER ROUTES ---
router.get('/api/customer/dashboard', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc);

  const [stats, recentOrdersRaw, notifsRaw] = await Promise.all([
    svc.db.rpc<Record<string, number>>('bp_customer_dashboard_stats', {
      p_user_id: auth.user.id
    }),
    svc.db.select<Record<string, unknown>>('orders', {
      customer_id: `eq.${auth.user.id}`,
      order: 'created_at.desc',
      limit: '5'
    }),
    svc.db.select<Record<string, unknown>>('notifications', {
      user_id: `eq.${auth.user.id}`,
      order: 'created_at.desc',
      limit: '5'
    })
  ]);

  return jsonResponse({
    stats,
    recentOrders: recentOrdersRaw.map((o) => mapOrder(o)),
    notifications: notifsRaw.map(mapNotification)
  });
});

router.post('/api/customer/orders', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { csrf: true });
  await svc.enforceRateLimit('create-order', auth.user.id, 30, 60);

  const parsed = createOrderSchema.safeParse(await readJsonBody(c.req));
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? 'INVALID_ORDER_PAYLOAD');
  }
  const idem = c.req.headers.get('idempotency-key')?.trim().slice(0, 120);
  const created = await svc.createCustomerOrder(
    c.url.origin,
    auth.user.id,
    { ...parsed.data, idempotencyKey: idem },
    { ipAddress: c.ipAddress, userAgent: c.userAgent }
  );
  return jsonResponse(created, 201);
});

router.get('/api/customer/orders', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc);
  const orderRows = await svc.db.select<Record<string, unknown>>('orders', {
    customer_id: `eq.${auth.user.id}`,
    order: 'created_at.desc',
    limit: '100'
  });
  const orderIds = orderRows.map((o) => String(o.id));
  const subRows =
    orderIds.length > 0
      ? await svc.db.select<Record<string, unknown>>('payment_submissions', {
          order_id: formatPostgrestIn(orderIds),
          order: 'created_at.desc'
        })
      : [];
  const subsByOrder = new Map<string, Array<ReturnType<typeof mapPaymentSubmission>>>();
  for (const s of subRows) {
    const oid = String(s.order_id);
    const list = subsByOrder.get(oid) ?? [];
    list.push(mapPaymentSubmission(s));
    subsByOrder.set(oid, list);
  }
  return jsonResponse({
    orders: orderRows.map((o) =>
      mapOrder(o, { paymentSubmissions: subsByOrder.get(String(o.id)) ?? [] })
    )
  });
});

router.get('/api/customer/orders/:id', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc);
  const orderRow = await svc.db.selectOne<Record<string, unknown>>('orders', {
    id: `eq.${c.params.id}`
  });
  if (!orderRow || String(orderRow.customer_id) !== auth.user.id) {
    throw new HttpError(404, 'ORDER_NOT_FOUND');
  }
  const subs = await svc.db.select<Record<string, unknown>>('payment_submissions', {
    order_id: `eq.${c.params.id}`,
    order: 'created_at.desc'
  });
  return jsonResponse(
    mapOrder(orderRow, { paymentSubmissions: subs.map((s) => mapPaymentSubmission(s)) })
  );
});

router.post('/api/customer/orders/:id/report-payment', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { csrf: true });
  await svc.enforceRateLimit('report-payment', auth.user.id, 15, 300);

  let transactionRef = '';
  let note = '';
  let proofBytes: Uint8Array | null = null;

  if (isMultipartRequest(c.req)) {
    const fd = await c.req.formData();
    transactionRef = String(fd.get('transactionRef') ?? '');
    note = String(fd.get('note') ?? '');
    const proof = fd.get('proof') ?? fd.get('file');
    if (proof instanceof File && proof.size > 0) {
      proofBytes = new Uint8Array(await proof.arrayBuffer());
    }
  } else {
    const body = await readJsonBody<{ transactionRef?: string; note?: string }>(c.req);
    transactionRef = typeof body.transactionRef === 'string' ? body.transactionRef : '';
    note = typeof body.note === 'string' ? body.note : '';
  }

  const orderRow = await svc.db.selectOne<Record<string, unknown>>('orders', {
    id: `eq.${c.params.id}`
  });
  if (!orderRow || String(orderRow.customer_id) !== auth.user.id) {
    throw new HttpError(404, 'ORDER_NOT_FOUND');
  }
  if (orderRow.status === 'PAYMENT_REPORTED') {
    throw new HttpError(409, 'PAYMENT_ALREADY_REPORTED');
  }
  if (orderRow.status !== 'PENDING_PAYMENT') {
    throw new HttpError(400, `ORDER_NOT_ACCEPTING_PAYMENT:${String(orderRow.status)}`);
  }
  const expIso = normalizeUtcIso(orderRow.reservation_expires_at as string);
  if (expIso && new Date(expIso).getTime() < Date.now()) {
    throw new HttpError(409, 'RESERVATION_EXPIRED');
  }

  let proofFilePath: string | null = null;
  let proofMimeType: string | null = null;
  if (proofBytes && proofBytes.length > 0) {
    const saved = await svc.db.saveValidatedImage('proofs', proofBytes);
    proofFilePath = saved.relativePath;
    proofMimeType = saved.mimeType;
  }

  const nowIso = new Date().toISOString();
  const updatedOrders = await svc.db.update(
    'orders',
    {
      id: `eq.${c.params.id}`,
      customer_id: `eq.${auth.user.id}`,
      status: 'eq.PENDING_PAYMENT'
    },
    { status: 'PAYMENT_REPORTED', updated_at: nowIso }
  );
  if (updatedOrders.length === 0) {
    throw new HttpError(409, 'ORDER_STATE_CHANGED');
  }

  const sub = await svc.db.insert<Record<string, unknown>>('payment_submissions', {
    order_id: c.params.id,
    customer_id: auth.user.id,
    transaction_ref: transactionRef.trim().slice(0, 120) || null,
    note: note.trim().slice(0, 500) || null,
    proof_file_path: proofFilePath,
    proof_mime_type: proofMimeType,
    status: 'REPORTED',
    created_at: nowIso,
    updated_at: nowIso
  });

  await svc.logAudit({
    actorId: auth.user.id,
    actorRole: 'CUSTOMER',
    action: 'CUSTOMER_PAYMENT_REPORTED',
    resourceType: 'Order',
    resourceId: c.params.id,
    ipAddress: c.ipAddress,
    userAgent: c.userAgent,
    metadata: { orderCode: orderRow.order_code, hasProof: Boolean(proofFilePath) }
  });

  return jsonResponse({
    ok: true,
    status: 'PAYMENT_REPORTED',
    submission: mapPaymentSubmission(sub)
  });
});

router.post('/api/customer/orders/:id/cancel', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { csrf: true });
  const cancelledRaw = await svc.db.rpc<Record<string, unknown>>('bp_cancel_order', {
    p_order_id: c.params.id,
    p_customer_id: auth.user.id
  });
  await svc.db.invalidatePublicCatalogCache();
  return jsonResponse(mapOrder(cancelledRaw));
});

router.get('/api/customer/payments', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc);
  const subRows = await svc.db.select<Record<string, unknown>>('payment_submissions', {
    customer_id: `eq.${auth.user.id}`,
    order: 'created_at.desc',
    limit: '100'
  });
  const orderIds = subRows.map((s) => String(s.order_id));
  const orderRows =
    orderIds.length > 0
      ? await svc.db.select<Record<string, unknown>>('orders', {
          id: formatPostgrestIn(orderIds)
        })
      : [];
  const orderMap = new Map(orderRows.map((o) => [String(o.id), mapOrder(o)]));

  return jsonResponse({
    payments: subRows.map((s) =>
      mapPaymentSubmission(s, { order: orderMap.get(String(s.order_id)) })
    )
  });
});

router.get('/api/customer/payments/:id/proof', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc);
  const isAdmin = auth.user.role === 'SUPER_ADMIN' && auth.mfaVerified;

  const sub = await svc.db.selectOne<Record<string, unknown>>('payment_submissions', {
    id: `eq.${c.params.id}`
  });
  if (!sub || !sub.proof_file_path) {
    throw new HttpError(404, 'PROOF_NOT_FOUND');
  }
  if (!isAdmin && String(sub.customer_id) !== auth.user.id) {
    throw new HttpError(403, 'ACCESS_DENIED');
  }

  const bytes = await svc.db.readPrivateFile(String(sub.proof_file_path));
  const headers = new Headers({
    'Content-Type': String(sub.proof_mime_type || 'image/png'),
    'Cache-Control': 'no-store, private'
  });
  applySecurityHeaders(headers, true);
  return new Response(toArrayBuffer(bytes), { status: 200, headers });
});

router.get('/api/customer/proxies/export', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc);
  const rawCountry = c.url.searchParams.get('country')?.trim().toUpperCase();
  const countryCode = rawCountry && /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : undefined;
  const txt = await svc.exportOwnedProxiesTxt(auth.user.id, countryCode);

  const headers = new Headers({
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Disposition': `attachment; filename="buyproxy-my-proxies${
      countryCode ? `-${countryCode.toLowerCase()}` : ''
    }.txt"`,
    'Cache-Control': 'no-store, private'
  });
  applySecurityHeaders(headers, true);
  return new Response(txt, { status: 200, headers });
});

router.get('/api/customer/proxies', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc);
  const items = await svc.db.select<Record<string, unknown>>('proxy_items', {
    owner_id: `eq.${auth.user.id}`,
    status: 'in.(DELIVERED,EXPIRED)',
    order: 'delivered_at.desc',
    limit: '1000'
  });

  const orderIds = items
    .map((i) => (i.reserved_order_id as string | null) ?? '')
    .filter(Boolean);
  const orders =
    orderIds.length > 0
      ? await svc.db.select<Record<string, unknown>>('orders', {
          id: formatPostgrestIn(orderIds),
          select: 'id,order_code'
        })
      : [];
  const orderCodeMap = new Map(orders.map((o) => [String(o.id), String(o.order_code)]));

  const proxies = await Promise.all(
    items.map(async (item) => ({
      id: String(item.id),
      country: String(item.country),
      host: String(item.host),
      port: Number(item.port),
      ipVersion: Number(item.ip_version ?? 4),
      username: await svc.crypto.decrypt(String(item.username_encrypted)),
      passwordMasked: '••••••••••••',
      password: null,
      protocol: String(item.protocol),
      proxyType: String(item.proxy_type),
      status: String(item.status),
      orderCode: item.reserved_order_id
        ? (orderCodeMap.get(String(item.reserved_order_id)) ?? null)
        : null,
      deliveredAt: normalizeUtcIso(item.delivered_at as string | null),
      expiresAt: normalizeUtcIso(item.expires_at as string | null)
    }))
  );

  return jsonResponse({ proxies });
});

router.get('/api/customer/proxies/:id/reveal', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc);
  await svc.enforceRateLimit('reveal-proxy', auth.user.id, 120, 60);

  const item = await svc.db.selectOne<Record<string, unknown>>('proxy_items', {
    id: `eq.${c.params.id}`
  });
  if (!item || String(item.owner_id) !== auth.user.id || item.status !== 'DELIVERED') {
    throw new HttpError(404, 'PROXY_NOT_FOUND');
  }
  return jsonResponse({
    id: String(item.id),
    host: String(item.host),
    port: Number(item.port),
    ipVersion: Number(item.ip_version ?? 4),
    username: await svc.crypto.decrypt(String(item.username_encrypted)),
    password: await svc.crypto.decrypt(String(item.password_encrypted))
  });
});

router.get('/api/customer/support', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc);
  const ticketRows = await svc.db.select<Record<string, unknown>>('support_tickets', {
    user_id: `eq.${auth.user.id}`,
    order: 'updated_at.desc',
    limit: '50'
  });
  const ticketIds = ticketRows.map((t) => String(t.id));
  const msgRows =
    ticketIds.length > 0
      ? await svc.db.select<Record<string, unknown>>('support_messages', {
          ticket_id: formatPostgrestIn(ticketIds),
          order: 'created_at.asc'
        })
      : [];
  const msgMap = new Map<string, Array<ReturnType<typeof mapSupportMessage>>>();
  for (const m of msgRows) {
    const tid = String(m.ticket_id);
    const list = msgMap.get(tid) ?? [];
    list.push(mapSupportMessage(m));
    msgMap.set(tid, list);
  }
  return jsonResponse({
    tickets: ticketRows.map((t) => mapSupportTicket(t, msgMap.get(String(t.id)) ?? []))
  });
});

router.post('/api/customer/support', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { csrf: true });
  const parsed = ticketSchema.safeParse(await readJsonBody(c.req));
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? 'INVALID_TICKET');
  }
  const nowIso = new Date().toISOString();
  const ticket = await svc.db.insert<Record<string, unknown>>('support_tickets', {
    user_id: auth.user.id,
    email: auth.user.email,
    full_name: auth.user.fullName,
    subject: parsed.data.subject,
    category: parsed.data.category || 'GENERAL',
    order_code: parsed.data.orderCode || null,
    status: 'OPEN',
    created_at: nowIso,
    updated_at: nowIso
  });
  const msg = await svc.db.insert<Record<string, unknown>>('support_messages', {
    ticket_id: String(ticket.id),
    sender_id: auth.user.id,
    sender_role: 'CUSTOMER',
    body: parsed.data.message,
    created_at: nowIso
  });
  return jsonResponse(mapSupportTicket(ticket, [mapSupportMessage(msg)]), 201);
});

router.post('/api/customer/support/:id/messages', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { csrf: true });
  const parsed = replySchema.safeParse(await readJsonBody(c.req));
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? 'INVALID_MESSAGE');
  }
  const ticket = await svc.db.selectOne<Record<string, unknown>>('support_tickets', {
    id: `eq.${c.params.id}`
  });
  if (!ticket || String(ticket.user_id) !== auth.user.id) {
    throw new HttpError(404, 'TICKET_NOT_FOUND');
  }
  const nowIso = new Date().toISOString();
  const msg = await svc.db.insert<Record<string, unknown>>('support_messages', {
    ticket_id: c.params.id,
    sender_id: auth.user.id,
    sender_role: 'CUSTOMER',
    body: parsed.data.body,
    created_at: nowIso
  });
  await svc.db.update(
    'support_tickets',
    { id: `eq.${c.params.id}` },
    { status: 'OPEN', updated_at: nowIso }
  );
  return jsonResponse(mapSupportMessage(msg), 201);
});

// --- ADMIN ROUTES (ALL REQUIRE SUPER_ADMIN + MFA + CSRF) ---
router.get('/api/admin/dashboard', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true });

  const [summary, readiness, paymentStatus, proxy6Status] = await Promise.all([
    svc.db.rpc<{
      totalCustomers: number;
      totalRevenueVnd: number;
      totalCostVnd: number;
      expiredProxies: number;
      orderCounts: Record<string, number>;
      inventoryGroups: Array<{ country: string; status: string; count: number }>;
      queues: unknown[];
    }>('bp_admin_dashboard_summary'),
    svc.checkReadiness(),
    svc.getPaymentConfigStatus(c.url.origin),
    svc.proxy6.getAccountStatus()
  ]);

  const countrySet = new Set<string>(COUNTRY_CODES);
  for (const r of summary.inventoryGroups || []) {
    countrySet.add(r.country.toUpperCase());
  }

  const inventoryByCountry = Array.from(countrySet).map((code) => {
    const rows = (summary.inventoryGroups || []).filter((r) => r.country === code);
    const get = (st: string) => rows.find((r) => r.status === st)?.count ?? 0;
    return {
      country: code,
      available: get('AVAILABLE'),
      reserved: get('RESERVED'),
      delivered: get('DELIVERED'),
      expired: get('EXPIRED'),
      disabled: get('DISABLED')
    };
  });

  const totalRevenueVnd = Number(summary.totalRevenueVnd ?? 0);
  const totalCostVnd = Number(summary.totalCostVnd ?? 0);
  const oc = summary.orderCounts || {};

  return jsonResponse({
    kpis: {
      totalCustomers: Number(summary.totalCustomers ?? 0),
      totalRevenueVnd,
      totalCostVnd,
      grossProfitVnd: totalRevenueVnd - totalCostVnd,
      totalAvailableInventory: inventoryByCountry.reduce((s, x) => s + x.available, 0),
      pendingPaymentOrders: oc.PENDING_PAYMENT ?? 0,
      pendingConfirmationOrders: oc.PAYMENT_REPORTED ?? 0,
      pendingDeliveryOrders: (oc.PAID ?? 0) + (oc.DELIVERING ?? 0),
      completedOrders: oc.COMPLETED ?? 0,
      expiredProxies: Number(summary.expiredProxies ?? 0)
    },
    inventoryByCountry,
    queues: summary.queues ?? [],
    paymentConfigured: paymentStatus.configured,
    proxy6Status,
    serverHealth: {
      ...readiness,
      memoryRssMb: 12,
      heapUsedMb: 8,
      loadAvg1m: 0.01,
      nodeVersion: 'Cloudflare Workers Edge'
    }
  });
});

router.get('/api/admin/products', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true });
  const rows = await svc.db.select('products', { order: 'country.asc,sale_price_vnd.asc' });
  return jsonResponse({ products: rows.map(mapProduct) });
});

router.post('/api/admin/products', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { adminMfa: true, csrf: true });
  const parsed = createProductSchema.safeParse(await readJsonBody(c.req));
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? 'INVALID_PRODUCT');
  }
  const slug = parsed.data.slug.toLowerCase();
  const dup = await svc.db.selectOne('products', { slug: `eq.${slug}` });
  if (dup) {
    throw new HttpError(
      409,
      `Mã slug "${slug}" đã tồn tại. Vui lòng nhập slug khác (ví dụ: ${slug}-2).`
    );
  }
  const nowIso = new Date().toISOString();
  const created = await svc.db.insert('products', {
    country: parsed.data.country.toUpperCase(),
    name: parsed.data.name,
    slug,
    protocol: parsed.data.protocol,
    proxy_type: parsed.data.proxyType,
    duration_days: parsed.data.durationDays,
    cost_price_vnd: parsed.data.costPriceVnd,
    sale_price_vnd: parsed.data.salePriceVnd,
    manual_stock_capacity: parsed.data.manualStockCapacity ?? 0,
    proxy6_enabled: parsed.data.proxy6Enabled ?? false,
    proxy6_version: parsed.data.proxy6Version ?? 4,
    description: parsed.data.description,
    features: parsed.data.features ?? [],
    is_active: parsed.data.isActive ?? true,
    created_at: nowIso,
    updated_at: nowIso
  });
  await svc.db.invalidatePublicCatalogCache();
  const mapped = mapProduct(created);
  await svc.logAudit({
    actorId: auth.user.id,
    actorRole: auth.user.role,
    action: 'ADMIN_PRODUCT_CREATED',
    resourceType: 'Product',
    resourceId: mapped.id,
    metadata: {
      country: mapped.country,
      salePriceVnd: mapped.salePriceVnd,
      proxy6Enabled: mapped.proxy6Enabled
    }
  });
  return jsonResponse(mapped, 201);
});

router.patch('/api/admin/products/:id', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { adminMfa: true, csrf: true });
  const parsed = updateProductSchema.safeParse(await readJsonBody(c.req));
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? 'INVALID_PRODUCT_PATCH');
  }
  const existing = await svc.db.selectOne('products', { id: `eq.${c.params.id}` });
  if (!existing) throw new HttpError(404, 'PRODUCT_NOT_FOUND');

  const d = parsed.data;
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (d.country !== undefined) patch.country = d.country.toUpperCase();
  if (d.name !== undefined) patch.name = d.name;
  if (d.protocol !== undefined) patch.protocol = d.protocol;
  if (d.proxyType !== undefined) patch.proxy_type = d.proxyType;
  if (d.durationDays !== undefined) patch.duration_days = d.durationDays;
  if (d.costPriceVnd !== undefined) patch.cost_price_vnd = d.costPriceVnd;
  if (d.salePriceVnd !== undefined) patch.sale_price_vnd = d.salePriceVnd;
  if (d.manualStockCapacity !== undefined) patch.manual_stock_capacity = d.manualStockCapacity;
  if (d.proxy6Enabled !== undefined) patch.proxy6_enabled = d.proxy6Enabled;
  if (d.proxy6Version !== undefined) patch.proxy6_version = d.proxy6Version;
  if (d.description !== undefined) patch.description = d.description;
  if (d.features !== undefined) patch.features = d.features;
  if (d.isActive !== undefined) patch.is_active = d.isActive;

  const updatedRows = await svc.db.update('products', { id: `eq.${c.params.id}` }, patch);
  await svc.db.invalidatePublicCatalogCache();
  const mapped = mapProduct(updatedRows[0]);
  await svc.logAudit({
    actorId: auth.user.id,
    actorRole: auth.user.role,
    action: 'ADMIN_PRODUCT_UPDATED',
    resourceType: 'Product',
    resourceId: c.params.id
  });
  return jsonResponse(mapped);
});

router.delete('/api/admin/products/:id', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { adminMfa: true, csrf: true });
  const existing = await svc.db.selectOne('products', { id: `eq.${c.params.id}` });
  if (!existing) throw new HttpError(404, 'PRODUCT_NOT_FOUND');

  const activeOrders = await svc.db.count('orders', {
    product_id: `eq.${c.params.id}`,
    status: 'in.(PENDING_PAYMENT,PAYMENT_REPORTED,PAID,DELIVERING)'
  });
  if (activeOrders > 0) {
    throw new HttpError(
      409,
      'Không thể xóa gói sản phẩm đang có đơn hàng chưa hoàn tất. Hãy Tạm khóa gói thay vì xóa.'
    );
  }

  await svc.db.delete('products', { id: `eq.${c.params.id}` });
  await svc.db.invalidatePublicCatalogCache();
  await svc.logAudit({
    actorId: auth.user.id,
    actorRole: auth.user.role,
    action: 'ADMIN_PRODUCT_DELETED',
    resourceType: 'Product',
    resourceId: c.params.id
  });
  return jsonResponse({ ok: true, id: c.params.id });
});

// --- INVENTORY ---
router.get('/api/admin/inventory', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true });

  const country = c.url.searchParams.get('country')?.trim().toUpperCase();
  const status = c.url.searchParams.get('status')?.trim().toUpperCase();
  const protocol = c.url.searchParams.get('protocol')?.trim().toUpperCase();
  const page = Math.max(1, Number.parseInt(c.url.searchParams.get('page') || '1', 10) || 1);
  const pageSize = Math.min(
    100,
    Math.max(10, Number.parseInt(c.url.searchParams.get('pageSize') || '50', 10) || 50)
  );

  const query: Record<string, string> = {
    select:
      'id,country,host,port,ip_version,protocol,proxy_type,cost_price_vnd,sale_price_vnd,status,reserved_order_id,owner_id,delivered_at,expires_at,created_at',
    order: 'created_at.desc',
    limit: String(pageSize),
    offset: String((page - 1) * pageSize)
  };
  if (country && /^[A-Z]{2}$/.test(country)) query.country = `eq.${country}`;
  if (status && ['AVAILABLE', 'RESERVED', 'DELIVERED', 'EXPIRED', 'DISABLED'].includes(status)) {
    query.status = `eq.${status}`;
  }
  if (protocol && ['HTTP', 'HTTPS', 'SOCKS5'].includes(protocol)) {
    query.protocol = `eq.${protocol}`;
  }

  const { total, rows } = await svc.db.selectWithCount('proxy_items', query);
  return jsonResponse({
    total,
    page,
    pageSize,
    items: rows.map(mapProxyItemAdmin)
  });
});

router.patch('/api/admin/inventory/:id', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { adminMfa: true, csrf: true });
  const parsed = updateInventorySchema.safeParse(await readJsonBody(c.req));
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? 'INVALID_INVENTORY_PATCH');
  }
  const item = await svc.db.selectOne('proxy_items', { id: `eq.${c.params.id}` });
  if (!item) throw new HttpError(404, 'PROXY_NOT_FOUND');

  if (
    parsed.data.status === 'AVAILABLE' &&
    (item.status === 'DELIVERED' || item.status === 'RESERVED')
  ) {
    throw new HttpError(409, 'CANNOT_REOPEN_ALLOCATED_PROXY');
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (parsed.data.status) patch.status = parsed.data.status as ProxyStatus;
  if (parsed.data.costPriceVnd !== undefined) patch.cost_price_vnd = parsed.data.costPriceVnd;
  if (parsed.data.salePriceVnd !== undefined) patch.sale_price_vnd = parsed.data.salePriceVnd;

  const updated = await svc.db.update('proxy_items', { id: `eq.${c.params.id}` }, patch);
  await svc.db.invalidatePublicCatalogCache();
  await svc.logAudit({
    actorId: auth.user.id,
    actorRole: auth.user.role,
    action: 'ADMIN_INVENTORY_ITEM_UPDATED',
    resourceType: 'ProxyItem',
    resourceId: c.params.id
  });
  return jsonResponse(mapProxyItemAdmin(updated[0]));
});

// --- TXT IMPORTS ---
router.post('/api/admin/imports/preview', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true, csrf: true });

  let bytes: Uint8Array | null = null;
  if (isMultipartRequest(c.req)) {
    const fd = await c.req.formData();
    const file = fd.get('file');
    if (file instanceof File) {
      bytes = new Uint8Array(await file.arrayBuffer());
    }
  } else {
    const body = await readJsonBody<{ content?: string }>(c.req);
    if (typeof body.content === 'string') {
      bytes = new TextEncoder().encode(body.content);
    }
  }
  if (!bytes || bytes.length === 0) throw new HttpError(400, 'EMPTY_TXT_FILE');
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x00) throw new HttpError(400, 'INVALID_TEXT_ENCODING');
  }

  const lines = new TextDecoder().decode(bytes).split(/\r?\n/);
  let totalLines = 0;
  let validLines = 0;
  let invalidLines = 0;
  let duplicateInFile = 0;
  const seenFingerprints = new Set<string>();
  const sampleFps: string[] = [];
  const previewRows: Array<Record<string, unknown>> = [];
  const invalidSamples: Array<{ lineNumber: number; error: string }> = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim()) continue;
    totalLines++;
    const parsed = parseProxyLine(raw, i + 1);
    if (!parsed.ok) {
      invalidLines++;
      if (invalidSamples.length < 30) {
        invalidSamples.push({ lineNumber: parsed.lineNumber, error: parsed.error });
      }
      continue;
    }
    validLines++;
    const fp = await svc.crypto.credentialFingerprint(
      parsed.data.host,
      parsed.data.port,
      parsed.data.username,
      parsed.data.password
    );
    if (seenFingerprints.has(fp)) {
      duplicateInFile++;
      continue;
    }
    seenFingerprints.add(fp);
    if (sampleFps.length < 200) sampleFps.push(fp);
    if (previewRows.length < 25) {
      previewRows.push({
        lineNumber: parsed.data.lineNumber,
        host: parsed.data.host,
        port: parsed.data.port,
        ipVersion: parsed.data.ipVersion,
        usernameMasked:
          parsed.data.username.length > 3 ? `${parsed.data.username.slice(0, 3)}***` : '***'
      });
    }
  }

  let duplicateInDb = 0;
  if (sampleFps.length > 0) {
    duplicateInDb = await svc.db.count('proxy_items', {
      credential_fingerprint: formatPostgrestIn(sampleFps)
    });
  }

  return jsonResponse({
    totalLines,
    validLines,
    invalidLines,
    duplicateInFile,
    duplicateInDb,
    estimatedNewImports: Math.max(0, seenFingerprints.size - duplicateInDb),
    previewRows,
    invalidSamples
  });
});

router.post('/api/admin/imports', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { adminMfa: true, csrf: true });

  let fileBytes: Uint8Array | null = null;
  let originalFileName = 'proxies.txt';
  const fields: Record<string, string> = {};

  if (isMultipartRequest(c.req)) {
    const fd = await c.req.formData();
    for (const [k, val] of fd.entries()) {
      if (val instanceof File) {
        originalFileName = val.name || 'proxies.txt';
        fileBytes = new Uint8Array(await val.arrayBuffer());
      } else {
        fields[k] = String(val ?? '');
      }
    }
  } else {
    const body = await readJsonBody<Record<string, unknown>>(c.req);
    if (typeof body.content === 'string') {
      fileBytes = new TextEncoder().encode(body.content);
    }
    if (typeof body.fileName === 'string') originalFileName = body.fileName;
    for (const k of ['country', 'protocol', 'proxyType', 'costPriceVnd', 'salePriceVnd', 'expiresAt']) {
      if (body[k] !== undefined && body[k] !== null) fields[k] = String(body[k]);
    }
  }

  if (!fileBytes) throw new HttpError(400, 'TXT_FILE_REQUIRED');
  const country = (fields.country || '').trim().toUpperCase();
  const protocol = (fields.protocol || 'HTTP').trim().toUpperCase();
  const proxyType = (fields.proxyType || 'DATACENTER').trim().toUpperCase();
  const costPriceVnd = Number.parseInt(fields.costPriceVnd || '0', 10);
  const salePriceVnd = Number.parseInt(fields.salePriceVnd || '0', 10);
  const expiresAt = fields.expiresAt ? new Date(fields.expiresAt) : null;

  if (!isValidCountryCode(country)) throw new HttpError(400, 'INVALID_COUNTRY');
  if (!['HTTP', 'HTTPS', 'SOCKS5'].includes(protocol)) throw new HttpError(400, 'INVALID_PROTOCOL');
  if (!['DATACENTER', 'ISP', 'RESIDENTIAL', 'MOBILE'].includes(proxyType)) {
    throw new HttpError(400, 'INVALID_PROXY_TYPE');
  }
  if (costPriceVnd < 0 || salePriceVnd <= 0) throw new HttpError(400, 'INVALID_PRICING');
  if (expiresAt && Number.isNaN(expiresAt.getTime())) {
    throw new HttpError(400, 'INVALID_EXPIRATION_DATE');
  }

  const saved = await svc.db.savePrivateTxt(fileBytes, originalFileName);
  const batch = await svc.db.insert<Record<string, unknown>>('import_batches', {
    uploaded_by_id: auth.user.id,
    country,
    original_file_name: saved.sanitizedName,
    stored_file_path: saved.relativePath,
    protocol,
    proxy_type: proxyType,
    cost_price_vnd: costPriceVnd,
    sale_price_vnd: salePriceVnd,
    expires_at: expiresAt ? expiresAt.toISOString() : null,
    status: 'PENDING'
  });

  const batchId = String(batch.id);
  if (fileBytes.length <= 80_000) {
    await svc.processInventoryImport(batchId);
  } else {
    c.ctx.waitUntil(svc.processInventoryImport(batchId).catch(() => null));
  }

  const refreshed = await svc.db.selectOne<Record<string, unknown>>('import_batches', {
    id: `eq.${batchId}`
  });
  return jsonResponse(mapImportBatch(refreshed ?? batch), 201);
});

router.get('/api/admin/imports', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true });
  const rows = await svc.db.select<Record<string, unknown>>('import_batches', {
    order: 'created_at.desc',
    limit: '100'
  });
  const uploaderIds = rows.map((r) => String(r.uploaded_by_id));
  const users =
    uploaderIds.length > 0
      ? await svc.db.select<DbUserRow>('users', {
          id: formatPostgrestIn(uploaderIds),
          select: 'id,email,full_name'
        })
      : [];
  const uMap = new Map(users.map((u) => [u.id, { id: u.id, email: u.email, fullName: u.full_name }]));
  return jsonResponse({
    batches: rows.map((r) => mapImportBatch(r, uMap.get(String(r.uploaded_by_id))))
  });
});

router.get('/api/admin/imports/:id', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true });
  const row = await svc.db.selectOne<Record<string, unknown>>('import_batches', {
    id: `eq.${c.params.id}`
  });
  if (!row) throw new HttpError(404, 'IMPORT_BATCH_NOT_FOUND');
  return jsonResponse(mapImportBatch(row));
});

// --- ORDERS, PAYMENTS & 1-CLICK PROXY6 / MANUAL DELIVERY ---
router.get('/api/admin/orders', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true });
  const status = c.url.searchParams.get('status')?.trim().toUpperCase();
  const query: Record<string, string> = {
    order: 'created_at.desc',
    limit: '200'
  };
  if (
    status &&
    [
      'PENDING_PAYMENT',
      'PAYMENT_REPORTED',
      'PAID',
      'DELIVERING',
      'COMPLETED',
      'CANCELLED',
      'EXPIRED'
    ].includes(status)
  ) {
    query.status = `eq.${status}`;
  }

  const orderRows = await svc.db.select<Record<string, unknown>>('orders', query);
  const customerIds = orderRows.map((o) => String(o.customer_id));
  const orderIds = orderRows.map((o) => String(o.id));

  const [customers, subs] = await Promise.all([
    customerIds.length > 0
      ? svc.db.select<DbUserRow>('users', {
          id: formatPostgrestIn(customerIds),
          select: 'id,email,full_name'
        })
      : Promise.resolve([]),
    orderIds.length > 0
      ? svc.db.select<Record<string, unknown>>('payment_submissions', {
          order_id: formatPostgrestIn(orderIds),
          order: 'created_at.desc'
        })
      : Promise.resolve([])
  ]);

  const cMap = new Map(
    customers.map((u) => [u.id, { id: u.id, email: u.email, fullName: u.full_name }])
  );
  const sMap = new Map<string, Array<ReturnType<typeof mapPaymentSubmission>>>();
  for (const s of subs) {
    const oid = String(s.order_id);
    const list = sMap.get(oid) ?? [];
    if (list.length < 3) list.push(mapPaymentSubmission(s));
    sMap.set(oid, list);
  }

  return jsonResponse({
    orders: orderRows.map((o) =>
      mapOrder(o, {
        customer: cMap.get(String(o.customer_id)) ?? {
          id: String(o.customer_id),
          email: '',
          fullName: ''
        },
        paymentSubmissions: sMap.get(String(o.id)) ?? []
      })
    )
  });
});

router.get('/api/admin/payments', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true });
  const status = c.url.searchParams.get('status')?.trim().toUpperCase();
  const query: Record<string, string> = {
    order: 'created_at.desc',
    limit: '200'
  };
  if (status && ['REPORTED', 'CONFIRMED', 'REJECTED'].includes(status)) {
    query.status = `eq.${status}`;
  }

  const subRows = await svc.db.select<Record<string, unknown>>('payment_submissions', query);
  const orderIds = subRows.map((s) => String(s.order_id));
  const customerIds = subRows.map((s) => String(s.customer_id));

  const [orders, customers] = await Promise.all([
    orderIds.length > 0
      ? svc.db.select<Record<string, unknown>>('orders', { id: formatPostgrestIn(orderIds) })
      : Promise.resolve([]),
    customerIds.length > 0
      ? svc.db.select<DbUserRow>('users', {
          id: formatPostgrestIn(customerIds),
          select: 'id,email,full_name'
        })
      : Promise.resolve([])
  ]);

  const oMap = new Map(orders.map((o) => [String(o.id), mapOrder(o)]));
  const cMap = new Map(
    customers.map((u) => [u.id, { id: u.id, email: u.email, fullName: u.full_name }])
  );

  return jsonResponse({
    payments: subRows.map((s) =>
      mapPaymentSubmission(s, {
        order: oMap.get(String(s.order_id)),
        customer: cMap.get(String(s.customer_id)) ?? {
          id: String(s.customer_id),
          email: '',
          fullName: ''
        }
      })
    )
  });
});

router.post('/api/admin/orders/:id/confirm-payment', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { adminMfa: true, csrf: true });
  const body = await readJsonBody<{ reviewNote?: string; autoDeliver?: boolean }>(c.req);

  const res = await svc.db.rpc<{
    idempotent: boolean;
    autoDispatch: boolean;
    fulfillmentMode: string;
    status: string;
    orderCode: string;
  }>('bp_confirm_payment', {
    p_order_id: c.params.id,
    p_admin_id: auth.user.id,
    p_review_note: body?.reviewNote ?? '',
    p_auto_deliver: body?.autoDeliver ?? true
  });

  let finalStatus = res.status;
  let deliveryError: string | null = null;

  if (!res.idempotent) {
    await svc.logAudit({
      actorId: auth.user.id,
      actorRole: auth.user.role,
      action: 'ADMIN_PAYMENT_CONFIRMED',
      resourceType: 'Order',
      resourceId: c.params.id,
      ipAddress: c.ipAddress,
      userAgent: c.userAgent,
      metadata: {
        orderCode: res.orderCode,
        fulfillmentMode: res.fulfillmentMode,
        autoDeliver: res.autoDispatch
      }
    });

    if (res.autoDispatch) {
      try {
        await svc.processOrderDelivery(c.params.id, auth.user.id);
        finalStatus = 'COMPLETED';
      } catch (err) {
        finalStatus = 'PAID';
        deliveryError = err instanceof Error ? err.message : 'DELIVERY_FAILED';
      }
    }
  }

  return jsonResponse({
    ok: true,
    ...res,
    status: finalStatus,
    fulfillmentError: deliveryError
  });
});

router.post('/api/admin/orders/:id/reject-payment', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { adminMfa: true, csrf: true });
  const body = await readJsonBody<{ reason?: string; cancelOrder?: boolean }>(c.req);
  if (!body?.reason?.trim()) {
    throw new HttpError(400, 'REJECTION_REASON_REQUIRED');
  }
  const res = await svc.db.rpc<{ ok: boolean; status: string }>('bp_reject_payment', {
    p_order_id: c.params.id,
    p_admin_id: auth.user.id,
    p_reason: body.reason.trim(),
    p_cancel_order: Boolean(body.cancelOrder)
  });
  await svc.db.invalidatePublicCatalogCache();
  await svc.logAudit({
    actorId: auth.user.id,
    actorRole: auth.user.role,
    action: 'ADMIN_PAYMENT_REJECTED',
    resourceType: 'Order',
    resourceId: c.params.id,
    ipAddress: c.ipAddress,
    userAgent: c.userAgent,
    metadata: { reason: body.reason, cancelled: Boolean(body.cancelOrder) }
  });
  return jsonResponse(res);
});

router.post('/api/admin/orders/:id/confirm-delivery', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { adminMfa: true, csrf: true });
  const rawBody = await readJsonBody<Record<string, unknown>>(c.req);
  const hasPayload = Object.keys(rawBody).length > 0;
  const parsed = hasPayload ? confirmDeliverySchema.safeParse(rawBody) : null;
  if (parsed && !parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? 'INVALID_DELIVERY_PAYLOAD');
  }
  const input = parsed?.success ? parsed.data : undefined;

  const orderRow = await svc.db.selectOne<Record<string, unknown>>('orders', {
    id: `eq.${c.params.id}`
  });
  if (!orderRow) throw new HttpError(404, 'ORDER_NOT_FOUND');

  if (orderRow.status === 'COMPLETED') {
    return jsonResponse({ ok: true, status: 'COMPLETED', alreadyQueued: true });
  }
  if (orderRow.status !== 'PAID' && orderRow.status !== 'DELIVERING') {
    throw new HttpError(409, `ORDER_MUST_BE_PAID_BEFORE_DELIVERY:${String(orderRow.status)}`);
  }

  const mode = String(orderRow.fulfillment_mode || 'INVENTORY');
  const hasManualLines = Boolean(input?.proxyLines?.trim());

  if (mode === 'MANUAL' || (mode === 'PROXY6' && hasManualLines)) {
    const rawText = input?.proxyLines?.trim() ?? '';
    if (!rawText) throw new HttpError(400, 'MANUAL_PROXY_LINES_REQUIRED');

    const lines = rawText.split(/\r?\n/);
    const expectedQty = Number(orderRow.quantity);
    const seenFps = new Set<string>();
    const encryptedItems: Array<Record<string, unknown>> = [];
    const invalidErrors: string[] = [];

    let durationDays = 30;
    if (orderRow.product_id) {
      const prod = await svc.db.selectOne<Record<string, unknown>>('products', {
        id: `eq.${String(orderRow.product_id)}`
      });
      if (prod?.duration_days) durationDays = Number(prod.duration_days);
    }

    let expiresIso = new Date(Date.now() + durationDays * 24 * 3600 * 1000).toISOString();
    if (input?.expiresAt?.trim()) {
      const d = new Date(input.expiresAt.trim());
      if (Number.isNaN(d.getTime())) throw new HttpError(400, 'INVALID_EXPIRATION_DATE');
      expiresIso = d.toISOString();
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const p = parseProxyLine(line, i + 1);
      if (!p.ok) {
        invalidErrors.push(`line ${p.lineNumber}: ${p.error}`);
        continue;
      }
      const fp = await svc.crypto.credentialFingerprint(
        p.data.host,
        p.data.port,
        p.data.username,
        p.data.password
      );
      if (seenFps.has(fp)) {
        throw new HttpError(400, 'DUPLICATE_PROXY_LINES_IN_SUBMISSION');
      }
      seenFps.add(fp);
      encryptedItems.push({
        host: p.data.host,
        port: p.data.port,
        ipVersion: p.data.ipVersion,
        usernameEncrypted: await svc.crypto.encrypt(p.data.username),
        passwordEncrypted: await svc.crypto.encrypt(p.data.password),
        credentialFingerprint: fp,
        proxy6ProxyId: null,
        expiresAt: expiresIso
      });
    }

    if (invalidErrors.length > 0) {
      throw new HttpError(400, `INVALID_PROXY_LINES: ${invalidErrors.slice(0, 5).join(', ')}`);
    }
    if (encryptedItems.length !== expectedQty) {
      throw new HttpError(
        400,
        `PROXY_COUNT_MISMATCH: expected ${expectedQty}, got ${encryptedItems.length}`
      );
    }

    const dupDbCount = await svc.db.count('proxy_items', {
      credential_fingerprint: formatPostgrestIn(Array.from(seenFps))
    });
    if (dupDbCount > 0) {
      throw new HttpError(409, 'PROXY_ALREADY_EXISTS_IN_SYSTEM');
    }

    const outcome = await svc.db.rpc<{ deliveredCount: number }>('bp_complete_proxy6_order', {
      p_order_id: c.params.id,
      p_proxy6_order_id: null,
      p_items: encryptedItems,
      p_override_unit_cost:
        typeof input?.costPriceVnd === 'number' ? input.costPriceVnd : null
    });

    await svc.db.invalidatePublicCatalogCache();
    await svc.logAudit({
      actorId: auth.user.id,
      actorRole: auth.user.role,
      action: 'ADMIN_MANUAL_DELIVERY_COMPLETED',
      resourceType: 'Order',
      resourceId: c.params.id,
      ipAddress: c.ipAddress,
      userAgent: c.userAgent,
      metadata: { orderCode: orderRow.order_code, deliveredCount: outcome.deliveredCount }
    });

    return jsonResponse({
      ok: true,
      status: 'COMPLETED',
      alreadyQueued: false,
      deliveredCount: outcome.deliveredCount
    });
  }

  await svc.db.update(
    'orders',
    { id: `eq.${c.params.id}` },
    { status: 'DELIVERING', updated_at: new Date().toISOString() }
  );
  const outcome = await svc.processOrderDelivery(c.params.id, auth.user.id);
  return jsonResponse({
    ok: true,
    status: 'COMPLETED',
    alreadyQueued: outcome.alreadyCompleted,
    deliveredCount: outcome.deliveredCount
  });
});

// --- CUSTOMERS ---
router.get('/api/admin/customers', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true });
  const users = await svc.db.select<DbUserRow>('users', {
    role: 'eq.CUSTOMER',
    order: 'created_at.desc',
    limit: '200'
  });
  const ids = users.map((u) => u.id);
  const [orders, proxies] = await Promise.all([
    ids.length > 0
      ? svc.db.select<{ customer_id: string }>('orders', {
          customer_id: formatPostgrestIn(ids),
          select: 'customer_id'
        })
      : Promise.resolve([]),
    ids.length > 0
      ? svc.db.select<{ owner_id: string }>('proxy_items', {
          owner_id: formatPostgrestIn(ids),
          select: 'owner_id'
        })
      : Promise.resolve([])
  ]);

  const orderCounts = new Map<string, number>();
  for (const o of orders) {
    orderCounts.set(o.customer_id, (orderCounts.get(o.customer_id) ?? 0) + 1);
  }
  const proxyCounts = new Map<string, number>();
  for (const p of proxies) {
    if (p.owner_id) proxyCounts.set(p.owner_id, (proxyCounts.get(p.owner_id) ?? 0) + 1);
  }

  return jsonResponse({
    customers: users.map((u) => {
      const m = mapUser(u);
      return {
        id: m.id,
        email: m.email,
        emailVerified: m.emailVerified,
        fullName: m.fullName,
        avatarUrl: m.avatarUrl,
        status: m.status,
        lastLoginAt: m.lastLoginAt,
        createdAt: m.createdAt,
        _count: {
          orders: orderCounts.get(m.id) ?? 0,
          ownedProxies: proxyCounts.get(m.id) ?? 0
        }
      };
    })
  });
});

router.patch('/api/admin/customers/:id/status', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { adminMfa: true, csrf: true });
  const parsed = customerStatusSchema.safeParse(await readJsonBody(c.req));
  if (!parsed.success) throw new HttpError(400, 'INVALID_ACCOUNT_STATUS');

  const target = await svc.db.selectOne<DbUserRow>('users', { id: `eq.${c.params.id}` });
  if (!target) throw new HttpError(404, 'CUSTOMER_NOT_FOUND');
  if (target.role === 'SUPER_ADMIN') {
    throw new HttpError(403, 'CANNOT_MODIFY_SUPER_ADMIN_HERE');
  }

  const nowIso = new Date().toISOString();
  const updated = await svc.db.update<DbUserRow>(
    'users',
    { id: `eq.${c.params.id}` },
    { status: parsed.data.status, updated_at: nowIso }
  );
  if (parsed.data.status === 'SUSPENDED') {
    await svc.db.update(
      'sessions',
      { user_id: `eq.${c.params.id}`, revoked_at: 'is.null' },
      { revoked_at: nowIso }
    );
  }
  await svc.logAudit({
    actorId: auth.user.id,
    actorRole: auth.user.role,
    action: 'ADMIN_CUSTOMER_STATUS_UPDATED',
    resourceType: 'User',
    resourceId: c.params.id,
    metadata: { beforeStatus: target.status, afterStatus: parsed.data.status }
  });
  return jsonResponse({
    id: updated[0].id,
    email: updated[0].email,
    status: updated[0].status,
    role: updated[0].role
  });
});

// --- REVENUE & EXPORTS ---
router.get('/api/admin/revenue', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true });

  const [byCountryRaw, recentExportsRaw] = await Promise.all([
    svc.db.rpc<
      Array<{
        country: string;
        completedOrders: number;
        proxiesSold: number;
        revenueVnd: number;
        costVnd: number;
      }>
    >('bp_admin_revenue_by_country'),
    svc.db.select<Record<string, unknown>>('export_jobs', {
      order: 'created_at.desc',
      limit: '20'
    })
  ]);

  const countrySet = new Set<string>(COUNTRY_CODES);
  for (const r of byCountryRaw || []) countrySet.add(r.country.toUpperCase());

  const byCountry = Array.from(countrySet).map((code) => {
    const row = (byCountryRaw || []).find((r) => r.country === code);
    const revenueVnd = Number(row?.revenueVnd ?? 0);
    const costVnd = Number(row?.costVnd ?? 0);
    const grossProfitVnd = revenueVnd - costVnd;
    return {
      country: code,
      completedOrders: Number(row?.completedOrders ?? 0),
      proxiesSold: Number(row?.proxiesSold ?? 0),
      revenueVnd,
      costVnd,
      grossProfitVnd,
      marginPercent:
        revenueVnd > 0 ? Number(((grossProfitVnd / revenueVnd) * 100).toFixed(1)) : 0
    };
  });

  const totalRevenueVnd = byCountry.reduce((s, r) => s + r.revenueVnd, 0);
  const totalCostVnd = byCountry.reduce((s, r) => s + r.costVnd, 0);
  const totalGrossProfitVnd = totalRevenueVnd - totalCostVnd;

  return jsonResponse({
    totals: {
      totalRevenueVnd,
      totalCostVnd,
      totalGrossProfitVnd,
      marginPercent:
        totalRevenueVnd > 0
          ? Number(((totalGrossProfitVnd / totalRevenueVnd) * 100).toFixed(1))
          : 0
    },
    byCountry,
    recentExports: recentExportsRaw.map(mapExportJob)
  });
});

router.post('/api/admin/revenue/export', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { adminMfa: true, csrf: true });
  const job = await svc.db.insert<Record<string, unknown>>('export_jobs', {
    requested_by_id: auth.user.id,
    export_type: 'REVENUE_CSV',
    status: 'PENDING'
  });
  const completed = await svc.processReportExport(String(job.id));
  await svc.logAudit({
    actorId: auth.user.id,
    actorRole: auth.user.role,
    action: 'ADMIN_REVENUE_EXPORT_REQUESTED',
    resourceType: 'ExportJob',
    resourceId: String(job.id)
  });
  return jsonResponse(completed ?? mapExportJob(job), 201);
});

router.get('/api/admin/exports/:id/download', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true });
  const job = await svc.db.selectOne<Record<string, unknown>>('export_jobs', {
    id: `eq.${c.params.id}`
  });
  if (!job || job.status !== 'COMPLETED' || !job.file_path) {
    throw new HttpError(404, 'EXPORT_NOT_READY');
  }
  const bytes = await svc.db.readPrivateFile(String(job.file_path));
  const filename = `buyproxy-${String(job.export_type).toLowerCase()}-${String(job.id).slice(0, 8)}.csv`;
  const headers = new Headers({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store, private'
  });
  applySecurityHeaders(headers, true);
  return new Response(toArrayBuffer(bytes), { status: 200, headers });
});

// --- SUPPORT ---
router.get('/api/admin/support', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true });
  const ticketRows = await svc.db.select<Record<string, unknown>>('support_tickets', {
    order: 'updated_at.desc',
    limit: '100'
  });
  const ticketIds = ticketRows.map((t) => String(t.id));
  const msgRows =
    ticketIds.length > 0
      ? await svc.db.select<Record<string, unknown>>('support_messages', {
          ticket_id: formatPostgrestIn(ticketIds),
          order: 'created_at.asc'
        })
      : [];
  const msgMap = new Map<string, Array<ReturnType<typeof mapSupportMessage>>>();
  for (const m of msgRows) {
    const tid = String(m.ticket_id);
    const list = msgMap.get(tid) ?? [];
    list.push(mapSupportMessage(m));
    msgMap.set(tid, list);
  }
  return jsonResponse({
    tickets: ticketRows.map((t) => mapSupportTicket(t, msgMap.get(String(t.id)) ?? []))
  });
});

router.post('/api/admin/support/:id/messages', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { adminMfa: true, csrf: true });
  const body = await readJsonBody<{ body?: string }>(c.req);
  if (!body?.body?.trim()) throw new HttpError(400, 'MESSAGE_REQUIRED');

  const ticket = await svc.db.selectOne('support_tickets', { id: `eq.${c.params.id}` });
  if (!ticket) throw new HttpError(404, 'TICKET_NOT_FOUND');

  const nowIso = new Date().toISOString();
  const msg = await svc.db.insert<Record<string, unknown>>('support_messages', {
    ticket_id: c.params.id,
    sender_id: auth.user.id,
    sender_role: 'SUPER_ADMIN',
    body: body.body.trim().slice(0, 4000),
    created_at: nowIso
  });
  await svc.db.update(
    'support_tickets',
    { id: `eq.${c.params.id}` },
    { status: 'IN_PROGRESS', updated_at: nowIso }
  );
  return jsonResponse(mapSupportMessage(msg), 201);
});

router.patch('/api/admin/support/:id/status', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true, csrf: true });
  const body = await readJsonBody<{ status?: TicketStatus }>(c.req);
  if (!body?.status || !['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'].includes(body.status)) {
    throw new HttpError(400, 'INVALID_TICKET_STATUS');
  }
  const updated = await svc.db.update(
    'support_tickets',
    { id: `eq.${c.params.id}` },
    { status: body.status, updated_at: new Date().toISOString() }
  );
  if (!updated[0]) throw new HttpError(404, 'TICKET_NOT_FOUND');
  return jsonResponse(mapSupportTicket(updated[0]));
});

// --- QUEUES (EDGE CRON & TRANSACTIONAL OUTBOX MONITOR) ---
router.get('/api/admin/queues', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true });
  const summary = await svc.db.rpc<{ queues: unknown[] }>('bp_admin_dashboard_summary');
  return jsonResponse({ queues: summary.queues ?? [] });
});

router.post('/api/admin/queues/:name/retry-failed', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true, csrf: true });
  const res = await svc.runScheduledMaintenance();
  return jsonResponse({
    ok: true,
    retried: res.retriedDeliveries + res.processedImports
  });
});

// --- SETTINGS & PROXY6 SUPPLIER API (STEP-UP MFA PROTECTED) ---
router.get('/api/admin/settings/payment', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true });
  return jsonResponse(await svc.getPaymentConfigStatus(c.url.origin));
});

router.put('/api/admin/settings/payment', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { adminMfa: true, csrf: true });
  const parsed = paymentSettingsSchema.safeParse(await readJsonBody(c.req));
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? 'INVALID_PAYMENT_SETTINGS');
  }
  const mfaCode = c.req.headers.get('x-mfa-code') || parsed.data.mfaCode;
  await svc.assertStepUpMfa(auth, mfaCode);

  await svc.getOrCreatePaymentConfig();
  await svc.db.update(
    'payment_configs',
    { id: 'eq.default' },
    {
      bank_name: parsed.data.bankName,
      bank_account_number: parsed.data.bankAccountNumber,
      bank_account_holder: parsed.data.bankAccountHolder,
      payment_instructions: parsed.data.paymentInstructions,
      reservation_ttl_minutes: parsed.data.reservationTtlMinutes,
      updated_by_id: auth.user.id,
      updated_at: new Date().toISOString()
    }
  );
  await svc.db.invalidatePublicCatalogCache();
  await svc.logAudit({
    actorId: auth.user.id,
    actorRole: auth.user.role,
    action: 'ADMIN_PAYMENT_SETTINGS_UPDATED',
    resourceType: 'PaymentConfig',
    resourceId: 'default',
    ipAddress: c.ipAddress,
    userAgent: c.userAgent
  });
  return jsonResponse(await svc.getPaymentConfigStatus(c.url.origin));
});

router.post('/api/admin/settings/payment/qr', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { adminMfa: true, csrf: true });

  let bytes: Uint8Array | null = null;
  let mfaCode = c.req.headers.get('x-mfa-code') || undefined;
  if (isMultipartRequest(c.req)) {
    const fd = await c.req.formData();
    const formMfa = fd.get('mfaCode');
    if (formMfa) mfaCode = String(formMfa);
    const file = fd.get('file') ?? fd.get('qr');
    if (file instanceof File) {
      bytes = new Uint8Array(await file.arrayBuffer());
    }
  }
  if (!bytes) throw new HttpError(400, 'QR_IMAGE_FILE_REQUIRED');

  await svc.assertStepUpMfa(auth, mfaCode);
  const saved = await svc.db.saveValidatedImage('qr', bytes, 5 * 1024 * 1024);
  await svc.getOrCreatePaymentConfig();
  await svc.db.update(
    'payment_configs',
    { id: 'eq.default' },
    {
      uploaded_qr_path: saved.relativePath,
      uploaded_qr_mime: saved.mimeType,
      updated_by_id: auth.user.id,
      updated_at: new Date().toISOString()
    }
  );
  await svc.db.invalidatePublicCatalogCache();
  await svc.logAudit({
    actorId: auth.user.id,
    actorRole: auth.user.role,
    action: 'ADMIN_PAYMENT_QR_REPLACED',
    resourceType: 'PaymentConfig',
    resourceId: 'default',
    ipAddress: c.ipAddress,
    userAgent: c.userAgent,
    metadata: { mimeType: saved.mimeType }
  });
  return jsonResponse(await svc.getPaymentConfigStatus(c.url.origin));
});

router.get('/api/admin/settings/proxy6', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true });
  return jsonResponse(await svc.proxy6.getAccountStatus());
});

router.put('/api/admin/settings/proxy6', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { adminMfa: true, csrf: true });
  const parsed = proxy6KeySchema.safeParse(await readJsonBody(c.req));
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? 'INVALID_PROXY6_SETTINGS');
  }
  const mfaCode = c.req.headers.get('x-mfa-code') || parsed.data.mfaCode;
  await svc.assertStepUpMfa(auth, mfaCode);

  const trimmed = parsed.data.apiKey.trim();
  await svc.getOrCreatePaymentConfig();

  if (!trimmed) {
    await svc.db.update(
      'payment_configs',
      { id: 'eq.default' },
      {
        proxy6_api_key_encrypted: null,
        updated_by_id: auth.user.id,
        updated_at: new Date().toISOString()
      }
    );
  } else {
    const check = await svc.proxy6.getAccountStatus(trimmed);
    if (!check.connected) {
      throw new HttpError(
        400,
        `Không thể kết nối Proxy6 với API Key vừa nhập: ${check.error || 'Key không hợp lệ'}`
      );
    }
    const enc = await svc.crypto.encrypt(trimmed);
    await svc.db.update(
      'payment_configs',
      { id: 'eq.default' },
      {
        proxy6_api_key_encrypted: enc,
        updated_by_id: auth.user.id,
        updated_at: new Date().toISOString()
      }
    );
  }

  await svc.db.invalidatePublicCatalogCache();
  await svc.logAudit({
    actorId: auth.user.id,
    actorRole: auth.user.role,
    action: trimmed ? 'ADMIN_PROXY6_KEY_UPDATED' : 'ADMIN_PROXY6_KEY_CLEARED',
    resourceType: 'PaymentConfig',
    resourceId: 'default',
    ipAddress: c.ipAddress,
    userAgent: c.userAgent
  });
  return jsonResponse(await svc.proxy6.getAccountStatus());
});

router.get('/api/admin/proxy6/countries', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true });
  const vRaw = Number.parseInt(c.url.searchParams.get('version') || '4', 10);
  const version: 3 | 4 | 6 = vRaw === 3 ? 3 : vRaw === 6 ? 6 : 4;
  const countries = await svc.proxy6.getAvailableCountries(version);
  return jsonResponse({ version, countries });
});

router.get('/api/admin/proxy6/quote', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true });
  const country = (c.url.searchParams.get('country') || '').trim().toUpperCase();
  if (!country || !isValidCountryCode(country)) {
    throw new HttpError(400, 'COUNTRY_REQUIRED');
  }
  const vRaw = Number.parseInt(c.url.searchParams.get('version') || '4', 10);
  const version: 3 | 4 | 6 = vRaw === 3 ? 3 : vRaw === 6 ? 6 : 4;
  const periodDays = Number.parseInt(c.url.searchParams.get('periodDays') || '30', 10) || 30;

  const [count, quote] = await Promise.all([
    svc.proxy6.getAvailableCount(country, version),
    svc.proxy6.getPriceQuote(1, periodDays, version).catch(() => null)
  ]);
  return jsonResponse({
    country,
    version,
    count,
    priceSingle: quote?.priceSingle ?? null,
    currency: quote?.currency ?? null
  });
});

// --- AUDIT & SECURITY ---
router.get('/api/admin/audit-logs', async (c) => {
  const svc = new EdgeAppServices(c.env);
  await requireAuth(c, svc, { adminMfa: true });
  const limit = Math.min(
    200,
    Math.max(10, Number.parseInt(c.url.searchParams.get('limit') || '100', 10) || 100)
  );
  const rows = await svc.db.select<Record<string, unknown>>('audit_logs', {
    order: 'created_at.desc',
    limit: String(limit)
  });
  const actorIds = rows.map((r) => (r.actor_id as string | null) ?? '').filter(Boolean);
  const actors =
    actorIds.length > 0
      ? await svc.db.select<DbUserRow>('users', {
          id: formatPostgrestIn(actorIds),
          select: 'id,email,full_name,role'
        })
      : [];
  const aMap = new Map(
    actors.map((a) => [a.id, { id: a.id, email: a.email, fullName: a.full_name, role: a.role }])
  );
  return jsonResponse({
    logs: rows.map((r) => mapAuditLog(r, r.actor_id ? aMap.get(String(r.actor_id)) : null))
  });
});

router.get('/api/admin/security', async (c) => {
  const svc = new EdgeAppServices(c.env);
  const auth = await requireAuth(c, svc, { adminMfa: true });
  const [activeSessions, eventsRaw, adminCount] = await Promise.all([
    svc.listUserSessions(auth.user.id),
    svc.db.select<Record<string, unknown>>('audit_logs', {
      action:
        'in.(AUTH_GOOGLE_LOGIN,ADMIN_MFA_FAILED,ADMIN_MFA_VERIFIED,ADMIN_PAYMENT_SETTINGS_UPDATED,ADMIN_PAYMENT_QR_REPLACED,ADMIN_PROXY6_KEY_UPDATED)',
      order: 'created_at.desc',
      limit: '30'
    }),
    svc.db.count('users', { role: 'eq.SUPER_ADMIN' })
  ]);

  return jsonResponse({
    currentSessionId: auth.sessionId,
    mfaEnabled: auth.user.mfaEnabled,
    mfaVerified: auth.mfaVerified,
    reauthValid: auth.reauthValid,
    superAdminCount: adminCount,
    activeSessions,
    recentSecurityEvents: eventsRaw.map((e) => mapAuditLog(e))
  });
});

// ===== STATIC ASSETS & DYNAMIC COUNTRY FALLBACK =====
async function handleFrontendAssetOrFallback(req: Request, url: URL, env: EdgeEnv): Promise<Response> {
  if (!env.ASSETS) {
    return jsonResponse({ statusCode: 404, message: 'NOT_FOUND' }, 404);
  }

  // Dynamic global ISO2 `/proxy/:country` & Next.js RSC `/proxy/:country.txt` fallback
  if (/^\/proxy\/[a-zA-Z]{2}\/?$/.test(url.pathname)) {
    const direct = await env.ASSETS.fetch(req);
    if (direct.status !== 404) return direct;
    const fallbackUrl = new URL('/proxy/_', url.origin);
    fallbackUrl.search = url.search;
    return env.ASSETS.fetch(new Request(fallbackUrl.toString(), req));
  }

  if (/^\/proxy\/[a-zA-Z]{2}\.txt$/.test(url.pathname)) {
    const direct = await env.ASSETS.fetch(req);
    if (direct.status !== 404) return direct;
    const fallbackUrl = new URL('/proxy/_.txt', url.origin);
    fallbackUrl.search = url.search;
    return env.ASSETS.fetch(new Request(fallbackUrl.toString(), req));
  }

  return env.ASSETS.fetch(req);
}

// ===== CLOUDFLARE WORKER ENTRYPOINT =====
export default {
  async fetch(request: Request, env: EdgeEnv, ctx: ExecutionContextLike): Promise<Response> {
    const url = new URL(request.url);

    if (!url.pathname.startsWith('/api/') && url.pathname !== '/api') {
      return handleFrontendAssetOrFallback(request, url, env);
    }

    const matched = router.match(request.method, url.pathname);
    if (!matched) {
      return jsonResponse(
        { statusCode: 404, error: 'Not Found', message: `Cannot ${request.method} ${url.pathname}` },
        404
      );
    }

    const routeCtx: RouteContext = {
      req: request,
      url,
      env,
      ctx,
      params: matched.params,
      cookies: parseCookies(request.headers.get('cookie')),
      ipAddress:
        request.headers.get('cf-connecting-ip') ||
        request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
        '0.0.0.0',
      userAgent: request.headers.get('user-agent') || ''
    };

    try {
      return await matched.handler(routeCtx);
    } catch (err) {
      if (err instanceof HttpError) {
        return jsonResponse(
          {
            statusCode: err.status,
            error: `HTTP_${err.status}`,
            message: err.message
          },
          err.status
        );
      }
      const message = err instanceof Error ? err.message : 'INTERNAL_SERVER_ERROR';
      return jsonResponse(
        {
          statusCode: 500,
          error: 'Internal Server Error',
          message
        },
        500
      );
    }
  },

  async scheduled(
    _controller: ScheduledControllerLike,
    env: EdgeEnv,
    ctx: ExecutionContextLike
  ): Promise<void> {
    ctx.waitUntil(
      (async () => {
        try {
          const svc = new EdgeAppServices(env);
          await svc.runScheduledMaintenance();
        } catch {
          // Avoid unhandled rejection if env vars are not yet populated
        }
      })()
    );
  }
};
