'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ShieldCheck, KeyRound, AlertCircle, Lock } from 'lucide-react';
import { BrandLogo } from '@/components/BrandLogo';
import { useAuth, useToast } from '@/components/Providers';
import { ThemeToggle } from '@/components/UiPrimitives';
import { apiFetch } from '@/lib/api';

function LoginInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, session, loading, refresh } = useAuth();
  const { toast } = useToast();

  const nextUrl = searchParams.get('next') || '/customer/dashboard';
  const oauthError = searchParams.get('error');
  const mfaPrompt = searchParams.get('mfa') === 'required';

  const [googleEnabled, setGoogleEnabled] = useState<boolean | null>(null);
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    apiFetch<{ googleEnabled: boolean }>('/api/auth/providers')
      .then((res) => setGoogleEnabled(res.googleEnabled))
      .catch(() => setGoogleEnabled(false));
  }, []);

  useEffect(() => {
    if (loading || !user) return;
    if (user.role === 'CUSTOMER') {
      router.replace(nextUrl.startsWith('/customer') ? nextUrl : '/customer/dashboard');
    } else if (user.role === 'SUPER_ADMIN' && session?.mfaVerified) {
      router.replace(nextUrl.startsWith('/admin') ? nextUrl : '/admin/dashboard');
    }
  }, [loading, user, session, nextUrl, router]);

  const handleStartMfaSetup = async () => {
    setSubmitting(true);
    try {
      const data = await apiFetch<{ secret: string; otpauthUrl: string }>('/api/auth/mfa/setup', {
        method: 'POST'
      });
      setMfaSetup(data);
      toast('Đã tạo khóa bí mật TOTP. Vui lòng thêm vào ứng dụng Authenticator và nhập mã 6 số.', 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Không thể khởi tạo MFA', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiFetch('/api/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({ code: mfaCode.trim() })
      });
      await refresh();
      toast('Xác thực MFA thành công', 'success');
      router.replace(nextUrl.startsWith('/admin') ? nextUrl : '/admin/dashboard');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Mã MFA không hợp lệ', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const needsAdminMfa = user?.role === 'SUPER_ADMIN' && !session?.mfaVerified;

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: 24
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', maxWidth: 1120, width: '100%', margin: '0 auto' }}>
        <Link href="/">
          <BrandLogo />
        </Link>
        <ThemeToggle />
      </div>

      <div style={{ maxWidth: 460, width: '100%', margin: '32px auto' }}>
        <div className="card card-body" style={{ padding: 32, display: 'grid', gap: 20 }}>
          {needsAdminMfa || mfaPrompt ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <KeyRound size={24} color="var(--brand-blue)" />
                <div>
                  <h1 className="h3">Xác thực 2 lớp (Super Admin MFA)</h1>
                  <div className="text-xs text-muted">
                    Bắt buộc xác thực TOTP trước khi truy cập Admin Portal
                  </div>
                </div>
              </div>

              {user && !user.mfaEnabled && !mfaSetup && (
                <div className="alert alert-info">
                  <div>
                    Tài khoản Super Admin chưa kích hoạt TOTP. Nhấn nút dưới để tạo khóa bí mật Authenticator.
                  </div>
                </div>
              )}

              {user && !user.mfaEnabled && !mfaSetup && (
                <button
                  type="button"
                  onClick={handleStartMfaSetup}
                  disabled={submitting}
                  className="btn btn-secondary btn-full"
                >
                  Khởi tạo mã TOTP Authenticator
                </button>
              )}

              {mfaSetup && (
                <div
                  style={{
                    padding: 14,
                    borderRadius: 10,
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                    display: 'grid',
                    gap: 8
                  }}
                >
                  <div className="text-xs text-muted">Khóa bí mật TOTP (nhập vào Google Authenticator / 1Password):</div>
                  <code className="mono" style={{ fontWeight: 700, wordBreak: 'break-all' }}>
                    {mfaSetup.secret}
                  </code>
                </div>
              )}

              <form onSubmit={handleVerifyMfa} style={{ display: 'grid', gap: 14 }}>
                <div className="field">
                  <label className="label" htmlFor="mfa-code">
                    Mã xác thực 6 chữ số
                  </label>
                  <input
                    id="mfa-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="000000"
                    className="input mono"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    required
                  />
                </div>
                <button
                  type="submit"
                  className="btn btn-primary btn-full btn-lg"
                  disabled={submitting || mfaCode.length !== 6}
                >
                  {submitting ? 'Đang xác minh...' : 'Xác thực & vào Admin Portal'}
                </button>
              </form>
            </>
          ) : (
            <>
              <div>
                <h1 className="h2" style={{ fontSize: '1.55rem' }}>
                  Đăng nhập HanaProxy
                </h1>
                <p className="text-muted text-sm" style={{ margin: '8px 0 0' }}>
                  Sử dụng tài khoản Google chính thức. Không cần tạo mật khẩu riêng.
                </p>
              </div>

              {oauthError && (
                <div className="alert alert-danger" role="alert">
                  <AlertCircle size={18} color="var(--brand-rose)" style={{ flexShrink: 0 }} />
                  <div className="text-sm">Đăng nhập Google thất bại: {oauthError}</div>
                </div>
              )}

              {googleEnabled === false && (
                <div className="alert alert-warning">
                  <AlertCircle size={18} color="var(--brand-amber)" style={{ flexShrink: 0 }} />
                  <div className="text-sm">
                    Chưa cấu hình <code>GOOGLE_CLIENT_ID</code> và <code>GOOGLE_CLIENT_SECRET</code> trên máy chủ. Xem hướng dẫn cấu hình Google OAuth 2.0 để kích hoạt.
                  </div>
                </div>
              )}

              <a
                href={`/api/auth/google/start?redirect=${encodeURIComponent(nextUrl)}`}
                className="btn btn-primary btn-lg btn-full"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                  padding: '14px 20px'
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, fontSize: '0.98rem' }}>
                  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                    <path fill="#ffffff" d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.48-1.71 4.35-5.27 4.35-3.17 0-5.76-2.63-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.1 14.69 3.1 12.17 3.1 7.12 3.1 3.04 7.18 3.04 12.5s4.08 9.4 9.13 9.4c5.27 0 8.76-3.71 8.76-8.92 0-.6-.07-1.06-.15-1.52z"/>
                  </svg>
                  <span>Tiếp tục với Google</span>
                </span>
                <span style={{ fontSize: '0.76rem', opacity: 0.88, fontWeight: 500 }}>
                  Continue with Google
                </span>
              </a>

              <div
                style={{
                  padding: 14,
                  borderRadius: 10,
                  background: 'var(--bg-subtle)',
                  display: 'grid',
                  gap: 8
                }}
                className="text-xs text-muted"
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <ShieldCheck size={15} color="var(--brand-emerald)" />
                  <span>Chỉ yêu cầu quyền tối thiểu: openid, email, profile.</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Lock size={15} color="var(--brand-blue)" />
                  <span>Không thu thập mật khẩu Google, không truy cập Gmail, Drive hay YouTube.</span>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <div style={{ textAlign: 'center' }} className="text-xs text-muted">
        Khi đăng nhập, bạn đồng ý với{' '}
        <Link href="/terms" style={{ textDecoration: 'underline' }}>
          Điều khoản sử dụng
        </Link>{' '}
        và{' '}
        <Link href="/privacy" style={{ textDecoration: 'underline' }}>
          Chính sách bảo mật
        </Link>
        .
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div style={{ padding: 48, textAlign: 'center' }}>Đang tải...</div>}>
      <LoginInner />
    </Suspense>
  );
}
