export interface AssetsFetcher {
  fetch(input: Request | URL | string, init?: RequestInit): Promise<Response>;
}

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

export interface ScheduledControllerLike {
  cron: string;
  scheduledTime: number;
}

export interface EdgeEnv {
  ASSETS?: AssetsFetcher;

  APP_NAME?: string;
  APP_ENV?: string;
  APP_URL?: string;
  COOKIE_SECURE?: string;

  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  SUPABASE_STORAGE_BUCKET?: string;

  SESSION_SECRET: string;
  ENCRYPTION_KEY: string;
  SESSION_TTL_HOURS?: string;

  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REDIRECT_URI?: string;
  GOOGLE_OIDC_ISSUER?: string;
  GOOGLE_JWKS_URI?: string;
  GOOGLE_TOKEN_ENDPOINT?: string;
  GOOGLE_AUTH_ENDPOINT?: string;

  SUPER_ADMIN_BOOTSTRAP_EMAIL?: string;

  PROXY6_API_KEY?: string;
  PROXY6_API_BASE_URL?: string;

  BANK_NAME?: string;
  BANK_ACCOUNT_NUMBER?: string;
  BANK_ACCOUNT_HOLDER?: string;
  PAYMENT_QR_IMAGE?: string;
  PAYMENT_INSTRUCTIONS?: string;
  RESERVATION_TTL_MINUTES?: string;

  TEST_AUTH_SECRET?: string;
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export type UserRole = 'CUSTOMER' | 'SUPER_ADMIN';
export type AccountStatus = 'ACTIVE' | 'SUSPENDED';
export type ProxyProtocol = 'HTTP' | 'HTTPS' | 'SOCKS5';
export type ProxyType = 'DATACENTER' | 'ISP' | 'RESIDENTIAL' | 'MOBILE';
export type ProxyStatus = 'AVAILABLE' | 'RESERVED' | 'DELIVERED' | 'EXPIRED' | 'DISABLED';
export type ImportBatchStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
export type OrderStatus =
  | 'PENDING_PAYMENT'
  | 'PAYMENT_REPORTED'
  | 'PAID'
  | 'DELIVERING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'EXPIRED';
export type PaymentSubmissionStatus = 'REPORTED' | 'CONFIRMED' | 'REJECTED';
export type TicketStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';

export interface DbUserRow {
  id: string;
  google_sub: string | null;
  email: string;
  email_verified: boolean;
  full_name: string;
  avatar_url: string | null;
  role: UserRole;
  status: AccountStatus;
  mfa_enabled: boolean;
  mfa_secret_encrypted: string | null;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbSessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  csrf_token: string;
  mfa_verified_at: string | null;
  reauth_until: string | null;
  ip_address: string | null;
  user_agent: string | null;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
}

export interface AuthenticatedContext {
  user: {
    id: string;
    googleSub: string | null;
    email: string;
    emailVerified: boolean;
    fullName: string;
    avatarUrl: string | null;
    role: UserRole;
    status: AccountStatus;
    mfaEnabled: boolean;
    mfaSecretEncrypted: string | null;
    lastLoginAt: string | null;
    createdAt: string;
    updatedAt: string;
  };
  sessionId: string;
  csrfToken: string;
  mfaVerified: boolean;
  reauthValid: boolean;
}
