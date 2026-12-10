import 'dotenv/config';
import path from 'node:path';

export interface AppConfig {
  appName: string;
  appEnv: 'development' | 'test' | 'staging' | 'production';
  port: number;
  host: string;
  appUrl: string;
  apiUrl: string;
  databaseUrl: string;
  redisUrl: string;
  sessionSecret: string;
  encryptionKey: string;
  googleClientId: string;
  googleClientSecret: string;
  googleRedirectUri: string;
  googleOidcIssuer: string;
  googleAuthEndpoint: string;
  googleTokenEndpoint: string;
  googleJwksUri: string;
  superAdminBootstrapEmail: string;
  privateStorageDir: string;
  webPublicImagesDir: string;
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  supabaseStorageBucket: string;
  bankName: string;
  bankAccountNumber: string;
  bankAccountHolder: string;
  paymentQrImage: string;
  paymentInstructions: string;
  reservationTtlMinutes: number;
  proxy6ApiKey: string;
  proxy6ApiBaseUrl: string;
  sessionTtlHours: number;
  cookieSecure: boolean;
  testAuthSecret: string;
}

function parseEnvMode(raw?: string): AppConfig['appEnv'] {
  const val = (raw ?? 'development').toLowerCase();
  if (val === 'production' || val === 'staging' || val === 'test') {
    return val;
  }
  return 'development';
}

export function loadConfig(): AppConfig {
  const appEnv = parseEnvMode(process.env.APP_ENV ?? process.env.NODE_ENV);
  const isProd = appEnv === 'production';

  const sessionSecret =
    process.env.SESSION_SECRET ||
    (isProd ? '' : 'dev_only_session_secret_0123456789abcdef0123456789abcdef');
  const encryptionKey =
    process.env.ENCRYPTION_KEY ||
    (isProd ? '' : '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');

  if (isProd && (sessionSecret.length < 32 || encryptionKey.length < 32)) {
    throw new Error('SESSION_SECRET and ENCRYPTION_KEY must be >= 32 chars in production');
  }

  return {
    appName: process.env.APP_NAME || 'BuyProxy',
    appEnv,
    port: Number.parseInt(process.env.PORT || '4000', 10),
    host: process.env.HOST || '::',
    appUrl: (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, ''),
    apiUrl: (process.env.API_URL || 'http://localhost:4000').replace(/\/$/, ''),
    databaseUrl:
      process.env.DATABASE_URL ||
      'postgresql://hanaproxy:hanaproxy_dev_pass@localhost:5432/hanaproxy?schema=public',
    redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
    sessionSecret,
    encryptionKey,
    googleClientId: process.env.GOOGLE_CLIENT_ID || '',
    googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    googleRedirectUri:
      process.env.GOOGLE_REDIRECT_URI || 'http://localhost:4000/api/auth/google/callback',
    googleOidcIssuer: process.env.GOOGLE_OIDC_ISSUER || 'https://accounts.google.com',
    googleAuthEndpoint:
      process.env.GOOGLE_AUTH_ENDPOINT || 'https://accounts.google.com/o/oauth2/v2/auth',
    googleTokenEndpoint:
      process.env.GOOGLE_TOKEN_ENDPOINT || 'https://oauth2.googleapis.com/token',
    googleJwksUri: process.env.GOOGLE_JWKS_URI || 'https://www.googleapis.com/oauth2/v3/certs',
    superAdminBootstrapEmail: (process.env.SUPER_ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase(),
    privateStorageDir: path.resolve(process.env.PRIVATE_STORAGE_DIR || './storage'),
    webPublicImagesDir: path.resolve(
      process.env.WEB_PUBLIC_IMAGES_DIR || path.join(__dirname, '../../../web/public/images')
    ),
    supabaseUrl: (process.env.SUPABASE_URL || '').trim().replace(/\/$/, ''),
    supabaseServiceRoleKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
    supabaseStorageBucket: (process.env.SUPABASE_STORAGE_BUCKET || 'hanaproxy-private').trim(),
    bankName: process.env.BANK_NAME || '',
    bankAccountNumber: process.env.BANK_ACCOUNT_NUMBER || '',
    bankAccountHolder: process.env.BANK_ACCOUNT_HOLDER || '',
    paymentQrImage: process.env.PAYMENT_QR_IMAGE || '/images/payment-qr.png',
    paymentInstructions:
      process.env.PAYMENT_INSTRUCTIONS ||
      'Chuyển khoản đúng số tiền và nội dung chuyển khoản duy nhất. Sau khi chuyển khoản thành công, bấm "Tôi đã chuyển khoản".',
    reservationTtlMinutes: Math.max(
      5,
      Number.parseInt(process.env.RESERVATION_TTL_MINUTES || '30', 10)
    ),
    proxy6ApiKey: (process.env.PROXY6_API_KEY || '').trim(),
    proxy6ApiBaseUrl: (process.env.PROXY6_API_BASE_URL || 'https://px6.link/api').trim().replace(/\/$/, ''),
    sessionTtlHours: Math.max(1, Number.parseInt(process.env.SESSION_TTL_HOURS || '24', 10)),
    cookieSecure:
      process.env.COOKIE_SECURE === 'true' ||
      (isProd && (process.env.APP_URL || '').startsWith('https://')),
    testAuthSecret: isProd ? '' : process.env.TEST_AUTH_SECRET || ''
  };
}
