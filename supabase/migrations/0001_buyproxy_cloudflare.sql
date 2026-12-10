-- ============================================================================
-- BUYPROXY (CLOUDFLARE WORKERS + PAGES + SUPABASE FREE EDITION)
-- Complete Idempotent Schema, Row-Level Security & Atomic PL/pgSQL Functions
--
-- Cách chạy:
-- Mở Supabase Dashboard -> SQL Editor -> New Query -> Dán toàn bộ file này -> Run
-- Hoàn toàn an toàn khi chạy lại nhiều lần (100% Idempotent, không mất dữ liệu).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. ENUMS (Idempotent)
DO $$ BEGIN
  CREATE TYPE "UserRole" AS ENUM ('CUSTOMER', 'SUPER_ADMIN');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "AccountStatus" AS ENUM ('ACTIVE', 'SUSPENDED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ProxyProtocol" AS ENUM ('HTTP', 'HTTPS', 'SOCKS5');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ProxyType" AS ENUM ('DATACENTER', 'ISP', 'RESIDENTIAL', 'MOBILE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ProxyStatus" AS ENUM ('AVAILABLE', 'RESERVED', 'DELIVERED', 'EXPIRED', 'DISABLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ImportBatchStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "OrderStatus" AS ENUM (
    'PENDING_PAYMENT',
    'PAYMENT_REPORTED',
    'PAID',
    'DELIVERING',
    'COMPLETED',
    'CANCELLED',
    'EXPIRED'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "PaymentSubmissionStatus" AS ENUM ('REPORTED', 'CONFIRMED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'PROCESSED', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "TicketStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ExportJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Upgrade legacy Country enum columns to TEXT if present
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND udt_name = 'Country'
  LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ALTER COLUMN %I TYPE TEXT USING %I::text',
      r.table_name, r.column_name, r.column_name
    );
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'Country') THEN
    DROP TYPE "Country";
  END IF;
END $$;

-- 2. CORE TABLES
CREATE TABLE IF NOT EXISTS public.users (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  google_sub TEXT UNIQUE,
  email TEXT NOT NULL UNIQUE,
  email_verified BOOLEAN NOT NULL DEFAULT false,
  full_name TEXT NOT NULL,
  avatar_url TEXT,
  role "UserRole" NOT NULL DEFAULT 'CUSTOMER',
  status "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
  mfa_enabled BOOLEAN NOT NULL DEFAULT false,
  mfa_secret_encrypted TEXT,
  last_login_at TIMESTAMP(3),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS users_role_status_idx ON public.users (role, status);

CREATE TABLE IF NOT EXISTS public.super_admin_bootstraps (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  email TEXT NOT NULL UNIQUE,
  google_sub TEXT UNIQUE,
  activated_at TIMESTAMP(3),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.sessions (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  csrf_token TEXT NOT NULL,
  mfa_verified_at TIMESTAMP(3),
  reauth_until TIMESTAMP(3),
  ip_address TEXT,
  user_agent TEXT,
  expires_at TIMESTAMP(3) NOT NULL,
  revoked_at TIMESTAMP(3),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS sessions_user_id_revoked_at_idx ON public.sessions (user_id, revoked_at);
CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON public.sessions (expires_at);

CREATE TABLE IF NOT EXISTS public.products (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  country TEXT NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  protocol "ProxyProtocol" NOT NULL DEFAULT 'HTTP',
  proxy_type "ProxyType" NOT NULL DEFAULT 'DATACENTER',
  duration_days INTEGER NOT NULL DEFAULT 30,
  cost_price_vnd INTEGER NOT NULL,
  sale_price_vnd INTEGER NOT NULL,
  manual_stock_capacity INTEGER NOT NULL DEFAULT 100,
  proxy6_enabled BOOLEAN NOT NULL DEFAULT false,
  proxy6_version INTEGER NOT NULL DEFAULT 4,
  description TEXT NOT NULL,
  features JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS products_country_is_active_idx ON public.products (country, is_active);

CREATE TABLE IF NOT EXISTS public.import_batches (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  uploaded_by_id TEXT NOT NULL REFERENCES public.users(id),
  country TEXT NOT NULL,
  original_file_name TEXT NOT NULL,
  stored_file_path TEXT NOT NULL,
  protocol "ProxyProtocol" NOT NULL,
  proxy_type "ProxyType" NOT NULL,
  cost_price_vnd INTEGER NOT NULL,
  sale_price_vnd INTEGER NOT NULL,
  expires_at TIMESTAMP(3),
  total_lines INTEGER NOT NULL DEFAULT 0,
  valid_lines INTEGER NOT NULL DEFAULT 0,
  imported_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  invalid_count INTEGER NOT NULL DEFAULT 0,
  status "ImportBatchStatus" NOT NULL DEFAULT 'PENDING',
  error_summary JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMP(3)
);
CREATE INDEX IF NOT EXISTS import_batches_country_status_idx ON public.import_batches (country, status);
CREATE INDEX IF NOT EXISTS import_batches_created_at_idx ON public.import_batches (created_at);

CREATE TABLE IF NOT EXISTS public.orders (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  order_code TEXT NOT NULL UNIQUE,
  transfer_content TEXT NOT NULL UNIQUE,
  customer_id TEXT NOT NULL REFERENCES public.users(id),
  product_id TEXT REFERENCES public.products(id) ON DELETE SET NULL,
  country TEXT NOT NULL,
  protocol "ProxyProtocol" NOT NULL,
  proxy_type "ProxyType" NOT NULL,
  quantity INTEGER NOT NULL,
  unit_cost_vnd INTEGER NOT NULL,
  unit_price_vnd INTEGER NOT NULL,
  total_cost_vnd INTEGER NOT NULL,
  total_amount_vnd INTEGER NOT NULL,
  status "OrderStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
  fulfillment_mode TEXT NOT NULL DEFAULT 'INVENTORY',
  proxy6_version INTEGER,
  proxy6_order_id TEXT,
  fulfillment_error TEXT,
  reservation_expires_at TIMESTAMP(3) NOT NULL,
  payment_snapshot JSONB NOT NULL,
  idempotency_key TEXT UNIQUE,
  paid_at TIMESTAMP(3),
  delivered_at TIMESTAMP(3),
  cancelled_at TIMESTAMP(3),
  cancel_reason TEXT,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS orders_customer_id_created_at_idx ON public.orders (customer_id, created_at);
CREATE INDEX IF NOT EXISTS orders_status_created_at_idx ON public.orders (status, created_at);
CREATE INDEX IF NOT EXISTS orders_status_reservation_expires_at_idx ON public.orders (status, reservation_expires_at);

CREATE TABLE IF NOT EXISTS public.proxy_items (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  country TEXT NOT NULL,
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  ip_version INTEGER NOT NULL DEFAULT 4,
  username_encrypted TEXT NOT NULL,
  password_encrypted TEXT NOT NULL,
  credential_fingerprint TEXT NOT NULL UNIQUE,
  protocol "ProxyProtocol" NOT NULL DEFAULT 'HTTP',
  proxy_type "ProxyType" NOT NULL DEFAULT 'DATACENTER',
  proxy6_proxy_id TEXT,
  cost_price_vnd INTEGER NOT NULL,
  sale_price_vnd INTEGER NOT NULL,
  status "ProxyStatus" NOT NULL DEFAULT 'AVAILABLE',
  import_batch_id TEXT REFERENCES public.import_batches(id) ON DELETE SET NULL,
  reserved_order_id TEXT REFERENCES public.orders(id) ON DELETE SET NULL,
  owner_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  reserved_until TIMESTAMP(3),
  delivered_at TIMESTAMP(3),
  expires_at TIMESTAMP(3),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS proxy_items_country_status_protocol_proxy_type_idx ON public.proxy_items (country, status, protocol, proxy_type);
CREATE INDEX IF NOT EXISTS proxy_items_reserved_order_id_idx ON public.proxy_items (reserved_order_id);
CREATE INDEX IF NOT EXISTS proxy_items_owner_id_status_idx ON public.proxy_items (owner_id, status);
CREATE INDEX IF NOT EXISTS proxy_items_status_reserved_until_idx ON public.proxy_items (status, reserved_until);
CREATE INDEX IF NOT EXISTS proxy_items_status_expires_at_idx ON public.proxy_items (status, expires_at);

CREATE TABLE IF NOT EXISTS public.payment_submissions (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES public.users(id),
  transaction_ref TEXT,
  note TEXT,
  proof_file_path TEXT,
  proof_mime_type TEXT,
  status "PaymentSubmissionStatus" NOT NULL DEFAULT 'REPORTED',
  reviewed_by_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMP(3),
  review_note TEXT,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS payment_submissions_order_id_status_idx ON public.payment_submissions (order_id, status);
CREATE INDEX IF NOT EXISTS payment_submissions_customer_id_created_at_idx ON public.payment_submissions (customer_id, created_at);

CREATE TABLE IF NOT EXISTS public.payment_configs (
  id TEXT PRIMARY KEY DEFAULT 'default',
  bank_name TEXT NOT NULL DEFAULT '',
  bank_account_number TEXT NOT NULL DEFAULT '',
  bank_account_holder TEXT NOT NULL DEFAULT '',
  payment_qr_image TEXT NOT NULL DEFAULT '/images/payment-qr.png',
  uploaded_qr_path TEXT,
  uploaded_qr_mime TEXT,
  payment_instructions TEXT NOT NULL DEFAULT '',
  reservation_ttl_minutes INTEGER NOT NULL DEFAULT 30,
  proxy6_api_key_encrypted TEXT,
  updated_by_id TEXT,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.outbox_events (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  aggregate_type TEXT NOT NULL,
  aggregate_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  status "OutboxStatus" NOT NULL DEFAULT 'PENDING',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  processed_at TIMESTAMP(3),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS outbox_events_status_created_at_idx ON public.outbox_events (status, created_at);

CREATE TABLE IF NOT EXISTS public.support_tickets (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  full_name TEXT NOT NULL,
  subject TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'GENERAL',
  status "TicketStatus" NOT NULL DEFAULT 'OPEN',
  order_code TEXT,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS support_tickets_user_id_status_idx ON public.support_tickets (user_id, status);
CREATE INDEX IF NOT EXISTS support_tickets_status_created_at_idx ON public.support_tickets (status, created_at);

CREATE TABLE IF NOT EXISTS public.support_messages (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  ticket_id TEXT NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  sender_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  sender_role TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS support_messages_ticket_id_created_at_idx ON public.support_messages (ticket_id, created_at);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  actor_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  actor_role TEXT,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  ip_address TEXT,
  user_agent TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS audit_logs_action_created_at_idx ON public.audit_logs (action, created_at);
CREATE INDEX IF NOT EXISTS audit_logs_actor_id_created_at_idx ON public.audit_logs (actor_id, created_at);
CREATE INDEX IF NOT EXISTS audit_logs_resource_type_resource_id_idx ON public.audit_logs (resource_type, resource_id);

CREATE TABLE IF NOT EXISTS public.notifications (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'INFO',
  read_at TIMESTAMP(3),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS notifications_user_id_read_at_idx ON public.notifications (user_id, read_at);

CREATE TABLE IF NOT EXISTS public.export_jobs (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  requested_by_id TEXT NOT NULL REFERENCES public.users(id),
  export_type TEXT NOT NULL,
  filters JSONB NOT NULL DEFAULT '{}'::jsonb,
  status "ExportJobStatus" NOT NULL DEFAULT 'PENDING',
  file_path TEXT,
  error_message TEXT,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMP(3)
);
CREATE INDEX IF NOT EXISTS export_jobs_requested_by_id_created_at_idx ON public.export_jobs (requested_by_id, created_at);

-- 3. EDGE SERVERLESS STATE TABLES (Replaces Redis on Cloudflare Free Tier)
CREATE TABLE IF NOT EXISTS public.oauth_states (
  state TEXT PRIMARY KEY,
  nonce TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  redirect_to TEXT NOT NULL,
  expires_at TIMESTAMP(3) NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS oauth_states_expires_at_idx ON public.oauth_states (expires_at);

CREATE TABLE IF NOT EXISTS public.edge_cache (
  cache_key TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  expires_at TIMESTAMP(3) NOT NULL,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS edge_cache_expires_at_idx ON public.edge_cache (expires_at);

CREATE TABLE IF NOT EXISTS public.rate_limits (
  bucket_key TEXT PRIMARY KEY,
  hits INTEGER NOT NULL DEFAULT 1,
  reset_at TIMESTAMP(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_limits_reset_at_idx ON public.rate_limits (reset_at);

-- Ensure additive columns & safe defaults on pre-existing Prisma tables
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS manual_stock_capacity INTEGER NOT NULL DEFAULT 100;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS proxy6_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS proxy6_version INTEGER NOT NULL DEFAULT 4;
ALTER TABLE public.proxy_items ADD COLUMN IF NOT EXISTS proxy6_proxy_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS fulfillment_mode TEXT NOT NULL DEFAULT 'INVENTORY';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS proxy6_version INTEGER;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS proxy6_order_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS fulfillment_error TEXT;
ALTER TABLE public.payment_configs ADD COLUMN IF NOT EXISTS proxy6_api_key_encrypted TEXT;

ALTER TABLE public.users ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
ALTER TABLE public.users ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.super_admin_bootstraps ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
ALTER TABLE public.sessions ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
ALTER TABLE public.products ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
ALTER TABLE public.products ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.import_batches ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
ALTER TABLE public.orders ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
ALTER TABLE public.orders ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.proxy_items ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
ALTER TABLE public.proxy_items ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.payment_submissions ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
ALTER TABLE public.payment_submissions ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.payment_configs ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.outbox_events ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
ALTER TABLE public.support_tickets ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
ALTER TABLE public.support_tickets ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.support_messages ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
ALTER TABLE public.audit_logs ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
ALTER TABLE public.notifications ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
ALTER TABLE public.export_jobs ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;

-- 4. ROW LEVEL SECURITY (Blocks public anon key; allows service_role / sb_secret_)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.super_admin_bootstraps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proxy_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbox_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.export_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.edge_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;

-- 5. SEED DEFAULT 5 COUNTRY PRODUCTS (Only inserts if slug does not exist)
INSERT INTO public.products (
  country, name, slug, protocol, proxy_type, duration_days,
  cost_price_vnd, sale_price_vnd, manual_stock_capacity, description, features, is_active
) VALUES
  (
    'US', 'US Dedicated HTTP Proxy - 30 Ngày', 'us-datacenter-http-30d', 'HTTP', 'DATACENTER', 30,
    22000, 39000, 100,
    'Proxy Hoa Kỳ độc quyền tốc độ cao, băng thông không giới hạn, bàn giao riêng 1 khách hàng.',
    '["IP Hoa Kỳ độc quyền 1:1","Băng thông không giới hạn","Định dạng IP:PORT:USER:PASS","Hỗ trợ IPv4 & IPv6"]'::jsonb, true
  ),
  (
    'CA', 'Canada Dedicated HTTP Proxy - 30 Ngày', 'ca-datacenter-http-30d', 'HTTP', 'DATACENTER', 30,
    24000, 42000, 100,
    'Proxy Canada ổn định tại Toronto & Montreal, sạch và độ trễ thấp sang Bắc Mỹ.',
    '["IP Canada độc quyền 1:1","Uptime mục tiêu 99.9%","Định dạng IP:PORT:USER:PASS","Hỗ trợ kỹ thuật ưu tiên"]'::jsonb, true
  ),
  (
    'JP', 'Japan Dedicated HTTP Proxy - 30 Ngày', 'jp-datacenter-http-30d', 'HTTP', 'DATACENTER', 30,
    26000, 45000, 100,
    'Proxy Nhật Bản tuyến cáp quang Á Châu trực tiếp tại Tokyo & Osaka.',
    '["IP Nhật Bản độc quyền 1:1","Ping thấp từ Việt Nam","Định dạng IP:PORT:USER:PASS","Tương thích mọi công cụ"]'::jsonb, true
  ),
  (
    'SG', 'Singapore Low-Latency HTTP Proxy - 30 Ngày', 'sg-datacenter-http-30d', 'HTTP', 'DATACENTER', 30,
    25000, 44000, 100,
    'Proxy Singapore độ trễ cực thấp cho khu vực Đông Nam Á và hệ thống vận hành 24/7.',
    '["IP Singapore độc quyền 1:1","Độ trễ tối ưu < 45ms","Định dạng IP:PORT:USER:PASS","Không chia sẻ người dùng"]'::jsonb, true
  ),
  (
    'MX', 'Mexico Dedicated HTTP Proxy - 30 Ngày', 'mx-datacenter-http-30d', 'HTTP', 'DATACENTER', 30,
    25000, 43000, 100,
    'Proxy Mexico chuyên dụng phục vụ mở rộng thị trường Mỹ Latinh.',
    '["IP Mexico độc quyền 1:1","Kết nối Bắc & Nam Mỹ","Định dạng IP:PORT:USER:PASS","Quản lý tập trung trên Portal"]'::jsonb, true
  )
ON CONFLICT (slug) DO NOTHING;

-- ============================================================================
-- 6. ATOMIC PL/PGSQL FUNCTIONS FOR EDGE WORKER
-- ============================================================================

-- 6.1 Distributed Rate Limiter
CREATE OR REPLACE FUNCTION public.bp_check_rate_limit(
  p_bucket_key TEXT,
  p_max INTEGER,
  p_window_sec INTEGER
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now TIMESTAMP(3) := CURRENT_TIMESTAMP;
  v_reset TIMESTAMP(3) := v_now + make_interval(secs => p_window_sec);
  v_hits INTEGER;
  v_actual_reset TIMESTAMP(3);
BEGIN
  INSERT INTO public.rate_limits (bucket_key, hits, reset_at)
  VALUES (p_bucket_key, 1, v_reset)
  ON CONFLICT (bucket_key) DO UPDATE
    SET hits = CASE
                 WHEN public.rate_limits.reset_at <= v_now THEN 1
                 ELSE public.rate_limits.hits + 1
               END,
        reset_at = CASE
                     WHEN public.rate_limits.reset_at <= v_now THEN v_reset
                     ELSE public.rate_limits.reset_at
                   END
  RETURNING hits, reset_at INTO v_hits, v_actual_reset;

  RETURN jsonb_build_object(
    'allowed', v_hits <= p_max,
    'remaining', GREATEST(0, p_max - v_hits),
    'retryAfterSec', GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_actual_reset - v_now)))::int)
  );
END;
$$;

-- 6.2 Single-use OAuth PKCE State Consumer
CREATE OR REPLACE FUNCTION public.bp_consume_oauth_state(
  p_state TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.oauth_states%ROWTYPE;
BEGIN
  DELETE FROM public.oauth_states
  WHERE state = p_state AND expires_at > CURRENT_TIMESTAMP
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'nonce', v_row.nonce,
    'codeVerifier', v_row.code_verifier,
    'redirectTo', v_row.redirect_to
  );
END;
$$;

-- 6.3 Public Stock Summary
CREATE OR REPLACE FUNCTION public.bp_public_stock_summary(
  p_country TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_groups JSONB;
BEGIN
  SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  INTO v_groups
  FROM (
    SELECT country, protocol::text AS protocol, proxy_type::text AS "proxyType", COUNT(*)::int AS count
    FROM public.proxy_items
    WHERE status = 'AVAILABLE'
      AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)
      AND (p_country IS NULL OR country = UPPER(p_country))
    GROUP BY country, protocol, proxy_type
  ) t;

  RETURN v_groups;
END;
$$;

-- 6.4 Customer Dashboard Stats
CREATE OR REPLACE FUNCTION public.bp_customer_dashboard_stats(
  p_user_id TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now TIMESTAMP(3) := CURRENT_TIMESTAMP;
  v_soon TIMESTAMP(3) := v_now + INTERVAL '7 days';
  v_active INT;
  v_expiring INT;
  v_pending_pay INT;
  v_pending_conf INT;
  v_completed INT;
BEGIN
  SELECT COUNT(*)::int INTO v_active
  FROM public.proxy_items
  WHERE owner_id = p_user_id
    AND status = 'DELIVERED'
    AND (expires_at IS NULL OR expires_at > v_now);

  SELECT COUNT(*)::int INTO v_expiring
  FROM public.proxy_items
  WHERE owner_id = p_user_id
    AND status = 'DELIVERED'
    AND expires_at > v_now AND expires_at <= v_soon;

  SELECT
    COUNT(*) FILTER (WHERE status = 'PENDING_PAYMENT')::int,
    COUNT(*) FILTER (WHERE status IN ('PAYMENT_REPORTED', 'PAID', 'DELIVERING'))::int,
    COUNT(*) FILTER (WHERE status = 'COMPLETED')::int
  INTO v_pending_pay, v_pending_conf, v_completed
  FROM public.orders
  WHERE customer_id = p_user_id;

  RETURN jsonb_build_object(
    'activeProxies', COALESCE(v_active, 0),
    'expiringSoonProxies', COALESCE(v_expiring, 0),
    'pendingPaymentOrders', COALESCE(v_pending_pay, 0),
    'pendingConfirmationOrders', COALESCE(v_pending_conf, 0),
    'completedOrders', COALESCE(v_completed, 0)
  );
END;
$$;

-- 6.5 Admin Dashboard Summary
CREATE OR REPLACE FUNCTION public.bp_admin_dashboard_summary()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_customers INT;
  v_total_rev BIGINT;
  v_total_cost BIGINT;
  v_expired_proxies INT;
  v_order_counts JSONB;
  v_inv_groups JSONB;
  v_queues JSONB;
BEGIN
  SELECT COUNT(*)::int INTO v_total_customers FROM public.users WHERE role = 'CUSTOMER';

  SELECT COALESCE(SUM(total_amount_vnd), 0), COALESCE(SUM(total_cost_vnd), 0)
  INTO v_total_rev, v_total_cost
  FROM public.orders
  WHERE status = 'COMPLETED';

  SELECT COUNT(*)::int INTO v_expired_proxies FROM public.proxy_items WHERE status = 'EXPIRED';

  SELECT COALESCE(jsonb_object_agg(status::text, cnt), '{}'::jsonb)
  INTO v_order_counts
  FROM (
    SELECT status, COUNT(*)::int AS cnt FROM public.orders GROUP BY status
  ) o;

  SELECT COALESCE(jsonb_agg(row_to_json(i)), '[]'::jsonb)
  INTO v_inv_groups
  FROM (
    SELECT country, status::text AS status, COUNT(*)::int AS count
    FROM public.proxy_items
    GROUP BY country, status
  ) i;

  v_queues := jsonb_build_array(
    jsonb_build_object(
      'name', 'inventory-import',
      'waiting', (SELECT COUNT(*)::int FROM public.import_batches WHERE status = 'PENDING'),
      'active', (SELECT COUNT(*)::int FROM public.import_batches WHERE status = 'PROCESSING'),
      'completed', (SELECT COUNT(*)::int FROM public.import_batches WHERE status = 'COMPLETED'),
      'failed', (SELECT COUNT(*)::int FROM public.import_batches WHERE status = 'FAILED'),
      'delayed', 0,
      'paused', false
    ),
    jsonb_build_object(
      'name', 'inventory-reservation',
      'waiting', 0,
      'active', (SELECT COUNT(*)::int FROM public.orders WHERE status = 'PENDING_PAYMENT'),
      'completed', (SELECT COUNT(*)::int FROM public.outbox_events WHERE event_type = 'RESERVATION_CREATED' AND status = 'PROCESSED'),
      'failed', (SELECT COUNT(*)::int FROM public.outbox_events WHERE event_type = 'RESERVATION_CREATED' AND status = 'FAILED'),
      'delayed', 0,
      'paused', false
    ),
    jsonb_build_object(
      'name', 'order-delivery',
      'waiting', (SELECT COUNT(*)::int FROM public.orders WHERE status = 'DELIVERING'),
      'active', 0,
      'completed', (SELECT COUNT(*)::int FROM public.orders WHERE status = 'COMPLETED'),
      'failed', (SELECT COUNT(*)::int FROM public.orders WHERE status = 'PAID' AND fulfillment_error IS NOT NULL),
      'delayed', 0,
      'paused', false
    ),
    jsonb_build_object(
      'name', 'reservation-expiration',
      'waiting', 0,
      'active', 0,
      'completed', (SELECT COUNT(*)::int FROM public.orders WHERE status = 'EXPIRED'),
      'failed', 0,
      'delayed', (SELECT COUNT(*)::int FROM public.orders WHERE status = 'PENDING_PAYMENT'),
      'paused', false
    ),
    jsonb_build_object(
      'name', 'report-export',
      'waiting', (SELECT COUNT(*)::int FROM public.export_jobs WHERE status = 'PENDING'),
      'active', (SELECT COUNT(*)::int FROM public.export_jobs WHERE status = 'PROCESSING'),
      'completed', (SELECT COUNT(*)::int FROM public.export_jobs WHERE status = 'COMPLETED'),
      'failed', (SELECT COUNT(*)::int FROM public.export_jobs WHERE status = 'FAILED'),
      'delayed', 0,
      'paused', false
    ),
    jsonb_build_object(
      'name', 'notification',
      'waiting', 0,
      'active', 0,
      'completed', (SELECT COUNT(*)::int FROM public.notifications),
      'failed', 0,
      'delayed', 0,
      'paused', false
    ),
    jsonb_build_object(
      'name', 'failed-jobs',
      'waiting', 0,
      'active', 0,
      'completed', 0,
      'failed', (SELECT COUNT(*)::int FROM public.outbox_events WHERE status = 'FAILED'),
      'delayed', 0,
      'paused', false
    )
  );

  RETURN jsonb_build_object(
    'totalCustomers', COALESCE(v_total_customers, 0),
    'totalRevenueVnd', COALESCE(v_total_rev, 0),
    'totalCostVnd', COALESCE(v_total_cost, 0),
    'expiredProxies', COALESCE(v_expired_proxies, 0),
    'orderCounts', v_order_counts,
    'inventoryGroups', v_inv_groups,
    'queues', v_queues
  );
END;
$$;

-- 6.6 Admin Revenue By Country
CREATE OR REPLACE FUNCTION public.bp_admin_revenue_by_country()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rows JSONB;
BEGIN
  SELECT COALESCE(jsonb_agg(row_to_json(r)), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT
      country,
      COUNT(*)::int AS "completedOrders",
      COALESCE(SUM(quantity), 0)::int AS "proxiesSold",
      COALESCE(SUM(total_amount_vnd), 0)::bigint AS "revenueVnd",
      COALESCE(SUM(total_cost_vnd), 0)::bigint AS "costVnd"
    FROM public.orders
    WHERE status = 'COMPLETED'
    GROUP BY country
  ) r;

  RETURN v_rows;
END;
$$;

-- 6.7 Atomic Order Creation (FOR UPDATE SKIP LOCKED + Proxy6 + Manual Stock Capacity)
CREATE OR REPLACE FUNCTION public.bp_create_order(
  p_customer_id TEXT,
  p_product_id TEXT,
  p_country TEXT,
  p_protocol TEXT,
  p_proxy_type TEXT,
  p_quantity INTEGER,
  p_order_code TEXT,
  p_transfer_content TEXT,
  p_reservation_expires_at TIMESTAMP(3),
  p_payment_snapshot JSONB,
  p_idempotency_key TEXT,
  p_proxy6_available INTEGER DEFAULT 0
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.orders%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_has_product BOOLEAN := false;
  v_locked_ids TEXT[];
  v_total_cost INTEGER;
  v_unit_cost INTEGER;
  v_unit_price INTEGER;
  v_FirstSale INTEGER;
  v_created public.orders%ROWTYPE;
  v_now TIMESTAMP(3) := CURRENT_TIMESTAMP;
BEGIN
  -- 0. Idempotency check
  IF p_idempotency_key IS NOT NULL AND p_idempotency_key <> '' THEN
    SELECT * INTO v_existing FROM public.orders WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF v_existing.customer_id <> p_customer_id THEN
        RAISE EXCEPTION 'IDEMPOTENCY_KEY_OWNERSHIP_MISMATCH';
      END IF;
      RETURN row_to_json(v_existing)::jsonb;
    END IF;
  END IF;

  IF p_product_id IS NOT NULL AND p_product_id <> '' THEN
    SELECT * INTO v_product FROM public.products WHERE id = p_product_id AND is_active = true FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'PRODUCT_NOT_FOUND';
    END IF;
    v_has_product := true;
  ELSE
    SELECT * INTO v_product
    FROM public.products
    WHERE country = UPPER(p_country)
      AND protocol = p_protocol::"ProxyProtocol"
      AND proxy_type = p_proxy_type::"ProxyType"
      AND is_active = true
    ORDER BY sale_price_vnd ASC
    LIMIT 1
    FOR UPDATE;
    IF FOUND THEN
      v_has_product := true;
    END IF;
  END IF;

  -- 1. Try pre-imported AVAILABLE proxies with FOR UPDATE SKIP LOCKED
  WITH locked AS (
    SELECT id, cost_price_vnd, sale_price_vnd
    FROM public.proxy_items
    WHERE country = UPPER(p_country)
      AND protocol = p_protocol::"ProxyProtocol"
      AND proxy_type = p_proxy_type::"ProxyType"
      AND status = 'AVAILABLE'
      AND (expires_at IS NULL OR expires_at > v_now)
    ORDER BY created_at ASC
    LIMIT p_quantity
    FOR UPDATE SKIP LOCKED
  )
  SELECT
    ARRAY_AGG(id),
    COALESCE(SUM(cost_price_vnd), 0)::int,
    COALESCE(MIN(sale_price_vnd), 0)::int
  INTO v_locked_ids, v_total_cost, v_FirstSale
  FROM locked;

  IF COALESCE(array_length(v_locked_ids, 1), 0) = p_quantity THEN
    v_unit_price := CASE WHEN v_has_product THEN v_product.sale_price_vnd ELSE v_FirstSale END;
    v_unit_cost := ROUND(v_total_cost::numeric / p_quantity)::int;

    INSERT INTO public.orders (
      order_code, transfer_content, customer_id, product_id, country,
      protocol, proxy_type, quantity, unit_cost_vnd, unit_price_vnd,
      total_cost_vnd, total_amount_vnd, status, fulfillment_mode,
      reservation_expires_at, payment_snapshot, idempotency_key, created_at, updated_at
    ) VALUES (
      p_order_code, p_transfer_content, p_customer_id,
      CASE WHEN v_has_product THEN v_product.id ELSE NULL END,
      UPPER(p_country), p_protocol::"ProxyProtocol", p_proxy_type::"ProxyType",
      p_quantity, v_unit_cost, v_unit_price, v_total_cost, v_unit_price * p_quantity,
      'PENDING_PAYMENT', 'INVENTORY', p_reservation_expires_at, p_payment_snapshot,
      NULLIF(p_idempotency_key, ''), v_now, v_now
    ) RETURNING * INTO v_created;

    UPDATE public.proxy_items
    SET status = 'RESERVED',
        reserved_order_id = v_created.id,
        reserved_until = p_reservation_expires_at,
        updated_at = v_now
    WHERE id = ANY(v_locked_ids) AND status = 'AVAILABLE';

    INSERT INTO public.outbox_events (
      aggregate_type, aggregate_id, event_type, idempotency_key, payload, status, processed_at
    ) VALUES (
      'Order', v_created.id, 'RESERVATION_CREATED', 'reserve-' || v_created.id,
      jsonb_build_object('orderId', v_created.id), 'PROCESSED', v_now
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    RETURN row_to_json(v_created)::jsonb;
  END IF;

  -- 2. Try Proxy6-enabled product
  IF v_has_product AND v_product.proxy6_enabled THEN
    IF p_proxy6_available < p_quantity THEN
      RAISE EXCEPTION 'INSUFFICIENT_PROXY6_STOCK: Kho Proxy6 tại % (v%) hiện chỉ còn % proxy khả dụng.',
        UPPER(p_country), v_product.proxy6_version, p_proxy6_available;
    END IF;

    INSERT INTO public.orders (
      order_code, transfer_content, customer_id, product_id, country,
      protocol, proxy_type, quantity, unit_cost_vnd, unit_price_vnd,
      total_cost_vnd, total_amount_vnd, status, fulfillment_mode, proxy6_version,
      reservation_expires_at, payment_snapshot, idempotency_key, created_at, updated_at
    ) VALUES (
      p_order_code, p_transfer_content, p_customer_id, v_product.id, UPPER(p_country),
      p_protocol::"ProxyProtocol", p_proxy_type::"ProxyType", p_quantity,
      v_product.cost_price_vnd, v_product.sale_price_vnd,
      v_product.cost_price_vnd * p_quantity, v_product.sale_price_vnd * p_quantity,
      'PENDING_PAYMENT', 'PROXY6', v_product.proxy6_version,
      p_reservation_expires_at, p_payment_snapshot,
      NULLIF(p_idempotency_key, ''), v_now, v_now
    ) RETURNING * INTO v_created;

    INSERT INTO public.outbox_events (
      aggregate_type, aggregate_id, event_type, idempotency_key, payload, status, processed_at
    ) VALUES (
      'Order', v_created.id, 'RESERVATION_CREATED', 'reserve-' || v_created.id,
      jsonb_build_object('orderId', v_created.id), 'PROCESSED', v_now
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    RETURN row_to_json(v_created)::jsonb;
  END IF;

  -- 3. Try Manual Stock Capacity on Product
  IF v_has_product AND v_product.manual_stock_capacity >= p_quantity THEN
    UPDATE public.products
    SET manual_stock_capacity = manual_stock_capacity - p_quantity,
        updated_at = v_now
    WHERE id = v_product.id;

    INSERT INTO public.orders (
      order_code, transfer_content, customer_id, product_id, country,
      protocol, proxy_type, quantity, unit_cost_vnd, unit_price_vnd,
      total_cost_vnd, total_amount_vnd, status, fulfillment_mode,
      reservation_expires_at, payment_snapshot, idempotency_key, created_at, updated_at
    ) VALUES (
      p_order_code, p_transfer_content, p_customer_id, v_product.id, UPPER(p_country),
      p_protocol::"ProxyProtocol", p_proxy_type::"ProxyType", p_quantity,
      v_product.cost_price_vnd, v_product.sale_price_vnd,
      v_product.cost_price_vnd * p_quantity, v_product.sale_price_vnd * p_quantity,
      'PENDING_PAYMENT', 'MANUAL', p_reservation_expires_at, p_payment_snapshot,
      NULLIF(p_idempotency_key, ''), v_now, v_now
    ) RETURNING * INTO v_created;

    INSERT INTO public.outbox_events (
      aggregate_type, aggregate_id, event_type, idempotency_key, payload, status, processed_at
    ) VALUES (
      'Order', v_created.id, 'RESERVATION_CREATED', 'reserve-' || v_created.id,
      jsonb_build_object('orderId', v_created.id), 'PROCESSED', v_now
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    RETURN row_to_json(v_created)::jsonb;
  END IF;

  RAISE EXCEPTION 'INSUFFICIENT_INVENTORY: Kho % hiện không đủ số lượng proxy khả dụng.', UPPER(p_country);
END;
$$;

-- 6.8 Atomic Confirm Payment
CREATE OR REPLACE FUNCTION public.bp_confirm_payment(
  p_order_id TEXT,
  p_admin_id TEXT,
  p_review_note TEXT,
  p_auto_deliver BOOLEAN DEFAULT true
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_auto BOOLEAN;
  v_next "OrderStatus";
  v_now TIMESTAMP(3) := CURRENT_TIMESTAMP;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF v_order.status IN ('PAID', 'DELIVERING', 'COMPLETED') THEN
    RETURN jsonb_build_object(
      'idempotent', true,
      'autoDispatch', false,
      'fulfillmentMode', v_order.fulfillment_mode,
      'status', v_order.status::text,
      'orderCode', v_order.order_code
    );
  END IF;

  IF v_order.status <> 'PAYMENT_REPORTED' THEN
    RAISE EXCEPTION 'CANNOT_CONFIRM_PAYMENT_IN_STATE:%', v_order.status;
  END IF;

  v_auto := (v_order.fulfillment_mode = 'PROXY6')
            OR (v_order.fulfillment_mode = 'INVENTORY' AND COALESCE(p_auto_deliver, false));
  v_next := CASE WHEN v_auto THEN 'DELIVERING'::"OrderStatus" ELSE 'PAID'::"OrderStatus" END;

  UPDATE public.orders
  SET status = v_next,
      paid_at = v_now,
      fulfillment_error = NULL,
      updated_at = v_now
  WHERE id = p_order_id;

  UPDATE public.payment_submissions
  SET status = 'CONFIRMED',
      reviewed_by_id = p_admin_id,
      reviewed_at = v_now,
      review_note = COALESCE(NULLIF(TRIM(p_review_note), ''), 'Đã xác nhận nhận đủ tiền chuyển khoản'),
      updated_at = v_now
  WHERE order_id = p_order_id AND status = 'REPORTED';

  IF v_auto THEN
    INSERT INTO public.outbox_events (
      aggregate_type, aggregate_id, event_type, idempotency_key, payload, status
    ) VALUES (
      'Order', p_order_id, 'ORDER_DELIVERY_REQUESTED', 'deliver-' || p_order_id,
      jsonb_build_object('orderId', p_order_id, 'actorId', p_admin_id), 'PENDING'
    ) ON CONFLICT (idempotency_key) DO UPDATE SET status = 'PENDING';
  END IF;

  RETURN jsonb_build_object(
    'idempotent', false,
    'autoDispatch', v_auto,
    'fulfillmentMode', v_order.fulfillment_mode,
    'status', v_next::text,
    'orderCode', v_order.order_code
  );
END;
$$;

-- 6.9 Atomic Inventory Delivery
CREATE OR REPLACE FUNCTION public.bp_deliver_inventory_order(
  p_order_id TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_ids TEXT[];
  v_now TIMESTAMP(3) := CURRENT_TIMESTAMP;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF v_order.status = 'COMPLETED' THEN
    RETURN jsonb_build_object(
      'deliveredCount', 0,
      'alreadyCompleted', true,
      'customerId', v_order.customer_id,
      'orderCode', v_order.order_code
    );
  END IF;

  IF v_order.status NOT IN ('PAID', 'DELIVERING') THEN
    RAISE EXCEPTION 'INVALID_ORDER_STATE_FOR_DELIVERY:%', v_order.status;
  END IF;

  SELECT ARRAY_AGG(id) INTO v_ids
  FROM (
    SELECT id FROM public.proxy_items
    WHERE reserved_order_id = p_order_id AND status = 'RESERVED'
    FOR UPDATE
  ) s;

  IF COALESCE(array_length(v_ids, 1), 0) <> v_order.quantity THEN
    RAISE EXCEPTION 'RESERVED_PROXY_MISMATCH:expected=%,actual=%',
      v_order.quantity, COALESCE(array_length(v_ids, 1), 0);
  END IF;

  UPDATE public.proxy_items
  SET status = 'DELIVERED',
      owner_id = v_order.customer_id,
      delivered_at = v_now,
      reserved_until = NULL,
      updated_at = v_now
  WHERE id = ANY(v_ids);

  UPDATE public.orders
  SET status = 'COMPLETED',
      delivered_at = v_now,
      fulfillment_error = NULL,
      updated_at = v_now
  WHERE id = p_order_id;

  UPDATE public.outbox_events
  SET status = 'PROCESSED', processed_at = v_now
  WHERE idempotency_key = 'deliver-' || p_order_id;

  INSERT INTO public.notifications (user_id, title, message, type)
  VALUES (
    v_order.customer_id,
    'Đơn hàng ' || v_order.order_code || ' đã được giao',
    v_order.quantity || ' proxy đã được cấp vào mục Proxy của tôi.',
    'SUCCESS'
  );

  RETURN jsonb_build_object(
    'deliveredCount', v_order.quantity,
    'alreadyCompleted', false,
    'customerId', v_order.customer_id,
    'orderCode', v_order.order_code
  );
END;
$$;

-- 6.10 Atomic Proxy6 / Manual Proxy Delivery Completion
CREATE OR REPLACE FUNCTION public.bp_complete_proxy6_order(
  p_order_id TEXT,
  p_proxy6_order_id TEXT,
  p_items JSONB,
  p_override_unit_cost INTEGER DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_item JSONB;
  v_unit_cost INTEGER;
  v_now TIMESTAMP(3) := CURRENT_TIMESTAMP;
  v_inserted INTEGER := 0;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF v_order.status = 'COMPLETED' THEN
    RETURN jsonb_build_object(
      'deliveredCount', 0,
      'alreadyCompleted', true,
      'customerId', v_order.customer_id,
      'orderCode', v_order.order_code
    );
  END IF;

  v_unit_cost := COALESCE(p_override_unit_cost, v_order.unit_cost_vnd);

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    INSERT INTO public.proxy_items (
      country, host, port, ip_version,
      username_encrypted, password_encrypted, credential_fingerprint,
      protocol, proxy_type, proxy6_proxy_id,
      cost_price_vnd, sale_price_vnd, status,
      reserved_order_id, owner_id, delivered_at, expires_at,
      created_at, updated_at
    ) VALUES (
      v_order.country,
      v_item->>'host',
      (v_item->>'port')::int,
      COALESCE((v_item->>'ipVersion')::int, 4),
      v_item->>'usernameEncrypted',
      v_item->>'passwordEncrypted',
      v_item->>'credentialFingerprint',
      v_order.protocol,
      v_order.proxy_type,
      NULLIF(v_item->>'proxy6ProxyId', ''),
      v_unit_cost,
      v_order.unit_price_vnd,
      'DELIVERED',
      v_order.id,
      v_order.customer_id,
      v_now,
      CASE
        WHEN v_item->>'expiresAt' IS NOT NULL AND v_item->>'expiresAt' <> ''
        THEN (v_item->>'expiresAt')::timestamptz AT TIME ZONE 'UTC'
        ELSE v_now + INTERVAL '30 days'
      END,
      v_now,
      v_now
    ) ON CONFLICT (credential_fingerprint) DO NOTHING;

    IF FOUND THEN
      v_inserted := v_inserted + 1;
    END IF;
  END LOOP;

  UPDATE public.orders
  SET status = 'COMPLETED',
      delivered_at = v_now,
      proxy6_order_id = COALESCE(NULLIF(p_proxy6_order_id, ''), proxy6_order_id),
      unit_cost_vnd = v_unit_cost,
      total_cost_vnd = v_unit_cost * v_order.quantity,
      fulfillment_error = NULL,
      updated_at = v_now
  WHERE id = p_order_id;

  UPDATE public.outbox_events
  SET status = 'PROCESSED', processed_at = v_now
  WHERE idempotency_key = 'deliver-' || p_order_id;

  INSERT INTO public.notifications (user_id, title, message, type)
  VALUES (
    v_order.customer_id,
    'Đơn hàng ' || v_order.order_code || ' đã được giao Proxy',
    v_order.quantity || ' proxy đã sẵn sàng tại mục Proxy của tôi.',
    'SUCCESS'
  );

  RETURN jsonb_build_object(
    'deliveredCount', v_inserted,
    'alreadyCompleted', false,
    'customerId', v_order.customer_id,
    'orderCode', v_order.order_code
  );
END;
$$;

-- 6.11 Atomic Customer Cancel Order
CREATE OR REPLACE FUNCTION public.bp_cancel_order(
  p_order_id TEXT,
  p_customer_id TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_now TIMESTAMP(3) := CURRENT_TIMESTAMP;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.customer_id <> p_customer_id THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF v_order.status <> 'PENDING_PAYMENT' THEN
    RAISE EXCEPTION 'ONLY_PENDING_ORDERS_CAN_BE_CANCELLED';
  END IF;

  IF v_order.fulfillment_mode = 'MANUAL' AND v_order.product_id IS NOT NULL THEN
    UPDATE public.products
    SET manual_stock_capacity = manual_stock_capacity + v_order.quantity,
        updated_at = v_now
    WHERE id = v_order.product_id;
  ELSIF v_order.fulfillment_mode = 'INVENTORY' THEN
    UPDATE public.proxy_items
    SET status = 'AVAILABLE',
        reserved_order_id = NULL,
        reserved_until = NULL,
        updated_at = v_now
    WHERE reserved_order_id = p_order_id AND status = 'RESERVED';
  END IF;

  UPDATE public.orders
  SET status = 'CANCELLED',
      cancelled_at = v_now,
      cancel_reason = 'CUSTOMER_CANCELLED',
      updated_at = v_now
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  RETURN row_to_json(v_order)::jsonb;
END;
$$;

-- 6.12 Atomic Admin Reject Payment
CREATE OR REPLACE FUNCTION public.bp_reject_payment(
  p_order_id TEXT,
  p_admin_id TEXT,
  p_reason TEXT,
  p_cancel_order BOOLEAN DEFAULT false
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_now TIMESTAMP(3) := CURRENT_TIMESTAMP;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF v_order.status <> 'PAYMENT_REPORTED' THEN
    RAISE EXCEPTION 'CANNOT_REJECT_PAYMENT_IN_STATE:%', v_order.status;
  END IF;

  UPDATE public.payment_submissions
  SET status = 'REJECTED',
      reviewed_by_id = p_admin_id,
      reviewed_at = v_now,
      review_note = LEFT(TRIM(p_reason), 500),
      updated_at = v_now
  WHERE order_id = p_order_id AND status = 'REPORTED';

  IF COALESCE(p_cancel_order, false) THEN
    IF v_order.fulfillment_mode = 'MANUAL' AND v_order.product_id IS NOT NULL THEN
      UPDATE public.products
      SET manual_stock_capacity = manual_stock_capacity + v_order.quantity,
          updated_at = v_now
      WHERE id = v_order.product_id;
    ELSIF v_order.fulfillment_mode = 'INVENTORY' THEN
      UPDATE public.proxy_items
      SET status = 'AVAILABLE',
          reserved_order_id = NULL,
          reserved_until = NULL,
          updated_at = v_now
      WHERE reserved_order_id = p_order_id AND status = 'RESERVED';
    END IF;

    UPDATE public.orders
    SET status = 'CANCELLED',
        cancelled_at = v_now,
        cancel_reason = LEFT(TRIM(p_reason), 500),
        updated_at = v_now
    WHERE id = p_order_id
    RETURNING * INTO v_order;
  ELSE
    UPDATE public.orders
    SET status = 'PENDING_PAYMENT',
        updated_at = v_now
    WHERE id = p_order_id
    RETURNING * INTO v_order;
  END IF;

  RETURN jsonb_build_object('ok', true, 'status', v_order.status::text);
END;
$$;

-- 6.13 Cron Trigger Sweep: Release Expired Reservations, Expire Old Proxies & Purge Ephemeral Tables
CREATE OR REPLACE FUNCTION public.bp_sweep_expired()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ord RECORD;
  v_now TIMESTAMP(3) := CURRENT_TIMESTAMP;
  v_expired_orders INT := 0;
  v_expired_proxies INT := 0;
BEGIN
  FOR v_ord IN
    SELECT id, fulfillment_mode, product_id, quantity
    FROM public.orders
    WHERE status = 'PENDING_PAYMENT'
      AND reservation_expires_at < v_now
    LIMIT 200
    FOR UPDATE SKIP LOCKED
  LOOP
    IF v_ord.fulfillment_mode = 'MANUAL' AND v_ord.product_id IS NOT NULL THEN
      UPDATE public.products
      SET manual_stock_capacity = manual_stock_capacity + v_ord.quantity,
          updated_at = v_now
      WHERE id = v_ord.product_id;
    ELSIF v_ord.fulfillment_mode = 'INVENTORY' THEN
      UPDATE public.proxy_items
      SET status = 'AVAILABLE',
          reserved_order_id = NULL,
          reserved_until = NULL,
          updated_at = v_now
      WHERE reserved_order_id = v_ord.id AND status = 'RESERVED';
    END IF;

    UPDATE public.orders
    SET status = 'EXPIRED',
        cancelled_at = v_now,
        cancel_reason = 'RESERVATION_TIMEOUT',
        updated_at = v_now
    WHERE id = v_ord.id;

    v_expired_orders := v_expired_orders + 1;
  END LOOP;

  WITH exp AS (
    UPDATE public.proxy_items
    SET status = 'EXPIRED', updated_at = v_now
    WHERE status IN ('AVAILABLE', 'DELIVERED')
      AND expires_at IS NOT NULL
      AND expires_at < v_now
    RETURNING 1
  )
  SELECT COUNT(*)::int INTO v_expired_proxies FROM exp;

  DELETE FROM public.oauth_states WHERE expires_at < v_now;
  DELETE FROM public.edge_cache WHERE expires_at < v_now;
  DELETE FROM public.rate_limits WHERE reset_at < v_now - INTERVAL '10 minutes';

  RETURN jsonb_build_object(
    'expiredOrders', v_expired_orders,
    'expiredProxies', v_expired_proxies
  );
END;
$$;

-- Restrict RPC execution to service_role / postgres (blocks public anon / authenticated roles)
REVOKE EXECUTE ON FUNCTION public.bp_check_rate_limit(TEXT, INTEGER, INTEGER) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.bp_consume_oauth_state(TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.bp_public_stock_summary(TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.bp_customer_dashboard_stats(TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.bp_admin_dashboard_summary() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.bp_admin_revenue_by_country() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.bp_create_order(TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TIMESTAMP(3), JSONB, TEXT, INTEGER) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.bp_confirm_payment(TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.bp_deliver_inventory_order(TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.bp_complete_proxy6_order(TEXT, TEXT, JSONB, INTEGER) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.bp_cancel_order(TEXT, TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.bp_reject_payment(TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.bp_sweep_expired() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT USAGE ON SCHEMA public TO service_role;
    GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
    GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM authenticated;
  END IF;
END $$;
