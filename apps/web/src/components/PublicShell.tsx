'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, X, ArrowRight, ShieldCheck } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { useAuth } from './Providers';
import { ThemeToggle } from './UiPrimitives';

const NAV_LINKS = [
  { href: '/pricing', label: 'Bảng giá' },
  { href: '/proxy/us', label: 'Kho Proxy' },
  { href: '/docs', label: 'Tài liệu' },
  { href: '/faq', label: 'FAQ' },
  { href: '/contact', label: 'Liên hệ' }
];

export function PublicShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user, session } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const portalHref =
    user?.role === 'SUPER_ADMIN' && session?.mfaVerified
      ? '/admin/dashboard'
      : '/customer/dashboard';

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <header className="pub-header">
        <div className="container pub-header-inner">
          <Link href="/" aria-label="HanaProxy Trang chủ">
            <BrandLogo />
          </Link>

          <nav className="pub-nav" aria-label="Điều hướng chính">
            {NAV_LINKS.map((item) => {
              const active =
                pathname === item.href ||
                (item.href === '/proxy/us' && pathname.startsWith('/proxy/'));
              return (
                <Link key={item.href} href={item.href} className={active ? 'active' : ''}>
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="pub-header-actions" style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
            <ThemeToggle />
            {user ? (
              <Link href={portalHref} className="btn btn-primary btn-sm">
                <span>{user.role === 'SUPER_ADMIN' ? 'Admin Portal' : 'Bảng điều khiển'}</span>
                <ArrowRight size={15} />
              </Link>
            ) : (
              <Link href="/login" className="btn btn-primary btn-sm">
                <span>Đăng nhập</span>
                <ArrowRight size={15} />
              </Link>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm mobile-menu-btn"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label="Mở menu di động"
            >
              {mobileOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div
            style={{
              background: 'var(--bg-surface)',
              borderBottom: '1px solid var(--border-subtle)',
              padding: '14px 24px 20px'
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {NAV_LINKS.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  style={{ padding: '10px 12px', borderRadius: 8, fontWeight: 600 }}
                >
                  {item.label}
                </Link>
              ))}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                {['us', 'ca', 'jp', 'sg', 'mx'].map((c) => (
                  <Link
                    key={c}
                    href={`/proxy/${c}`}
                    onClick={() => setMobileOpen(false)}
                    className="badge badge-blue"
                  >
                    Proxy {c.toUpperCase()}
                  </Link>
                ))}
              </div>
            </div>
          </div>
        )}
      </header>

      <main style={{ flex: 1 }}>{children}</main>

      <footer className="pub-footer">
        <div className="container">
          <div className="grid grid-4" style={{ gap: 32 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <BrandLogo />
              <p className="text-muted text-sm" style={{ margin: 0 }}>
                Nền tảng cung cấp proxy tĩnh từ kho vận hành riêng HanaProxy. Quản trị tồn kho minh bạch,
                thanh toán chuyển khoản QR cố định và đối soát thủ công an toàn.
              </p>
              <div className="text-xs text-muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <ShieldCheck size={15} color="var(--brand-emerald)" />
                <span>Mã hóa thông tin đăng nhập AES-256-GCM</span>
              </div>
            </div>

            <div>
              <div style={{ fontWeight: 700, marginBottom: 12, fontSize: '0.92rem' }}>Quốc gia hỗ trợ</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} className="text-sm text-muted">
                <Link href="/proxy/us">Proxy Hoa Kỳ (US)</Link>
                <Link href="/proxy/ca">Proxy Canada (CA)</Link>
                <Link href="/proxy/jp">Proxy Nhật Bản (JP)</Link>
                <Link href="/proxy/sg">Proxy Singapore (SG)</Link>
                <Link href="/proxy/mx">Proxy Mexico (MX)</Link>
              </div>
            </div>

            <div>
              <div style={{ fontWeight: 700, marginBottom: 12, fontSize: '0.92rem' }}>Tài nguyên</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} className="text-sm text-muted">
                <Link href="/pricing">Bảng giá & tồn kho</Link>
                <Link href="/docs">Tài liệu kỹ thuật</Link>
                <Link href="/faq">Câu hỏi thường gặp</Link>
                <Link href="/contact">Liên hệ hỗ trợ</Link>
                <Link href="/login">Đăng nhập Google</Link>
              </div>
            </div>

            <div>
              <div style={{ fontWeight: 700, marginBottom: 12, fontSize: '0.92rem' }}>Pháp lý & Chính sách</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} className="text-sm text-muted">
                <Link href="/terms">Điều khoản sử dụng</Link>
                <Link href="/privacy">Chính sách bảo mật</Link>
                <Link href="/refund-policy">Chính sách hoàn tiền</Link>
                <Link href="/acceptable-use">Quy định sử dụng hợp lệ</Link>
              </div>
            </div>
          </div>

          <div
            style={{
              marginTop: 40,
              paddingTop: 20,
              borderTop: '1px solid var(--border-subtle)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 12
            }}
            className="text-xs text-muted"
          >
            <span>© {new Date().getFullYear()} HanaProxy. Toàn bộ quyền được bảo lưu.</span>
            <span>Hạ tầng quản lý tồn kho riêng · Thanh toán QR ngân hàng xác nhận thủ công</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
