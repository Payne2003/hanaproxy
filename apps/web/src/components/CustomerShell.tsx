'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  ShoppingCart,
  Server,
  ClipboardList,
  CreditCard,
  LifeBuoy,
  UserCircle,
  Shield,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  Menu
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { useAuth } from './Providers';
import { Skeleton, ThemeToggle } from './UiPrimitives';

const CUSTOMER_MENU = [
  { href: '/customer/dashboard', label: 'Tổng quan', icon: LayoutDashboard },
  { href: '/customer/buy', label: 'Mua Proxy', icon: ShoppingCart },
  { href: '/customer/proxies', label: 'Proxy của tôi', icon: Server },
  { href: '/customer/orders', label: 'Đơn hàng', icon: ClipboardList },
  { href: '/customer/payments', label: 'Thanh toán', icon: CreditCard },
  { href: '/customer/support', label: 'Hỗ trợ', icon: LifeBuoy },
  { href: '/customer/profile', label: 'Tài khoản', icon: UserCircle },
  { href: '/customer/security', label: 'Bảo mật', icon: Shield }
];

export function CustomerShell({
  title,
  subtitle,
  children
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading, logout } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [loading, user, pathname, router]);

  if (loading || !user) {
    return (
      <div style={{ padding: 40, maxWidth: 900, margin: '0 auto', display: 'grid', gap: 16 }}>
        <Skeleton height={44} width="40%" />
        <Skeleton height={160} />
      </div>
    );
  }

  return (
    <div className="portal-shell">
      <div
        className={`mobile-backdrop ${mobileOpen ? 'open' : ''}`}
        onClick={() => setMobileOpen(false)}
      />

      <aside className={`portal-sidebar ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}>
        <div className="portal-sidebar-header">
          <Link href="/" aria-label="HanaProxy">
            <BrandLogo compact={collapsed} inverse />
          </Link>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ color: '#94a3b8', padding: 6 }}
            onClick={() => setCollapsed((v) => !v)}
            aria-label="Thu gọn thanh bên"
          >
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
        </div>

        <div style={{ padding: '12px 14px 4px' }}>
          {!collapsed && (
            <div className="text-xs" style={{ color: '#64748b', fontWeight: 700, letterSpacing: '0.06em' }}>
              CUSTOMER PORTAL
            </div>
          )}
        </div>

        <nav className="portal-nav" aria-label="Menu khách hàng">
          {CUSTOMER_MENU.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`portal-nav-item ${active ? 'active' : ''}`}
                onClick={() => setMobileOpen(false)}
                title={collapsed ? item.label : undefined}
              >
                <Icon size={18} style={{ flexShrink: 0 }} />
                {!collapsed && <span>{item.label}</span>}
              </Link>
            );
          })}
        </nav>

        <div style={{ padding: 12, borderTop: '1px solid var(--border-sidebar)' }}>
          <button
            type="button"
            onClick={() => void logout()}
            className="portal-nav-item"
            style={{ width: '100%', background: 'transparent', border: 'none', cursor: 'pointer' }}
          >
            <LogOut size={18} style={{ flexShrink: 0 }} />
            {!collapsed && <span>Đăng xuất</span>}
          </button>
        </div>
      </aside>

      <div className="portal-main">
        <header className="portal-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm mobile-menu-btn"
              onClick={() => setMobileOpen(true)}
              aria-label="Mở menu điều hướng"
            >
              <Menu size={20} />
            </button>
            <div>
              <h1 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 700 }}>{title}</h1>
              {subtitle && <div className="text-xs text-muted">{subtitle}</div>}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {user.role === 'SUPER_ADMIN' && (
              <Link href="/admin/dashboard" className="badge badge-blue">
                Mở Admin Portal
              </Link>
            )}
            <ThemeToggle />
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '0.85rem', fontWeight: 600 }}>{user.fullName}</div>
              <div className="text-xs text-muted">{user.email}</div>
            </div>
          </div>
        </header>

        <main className="portal-content">{children}</main>
      </div>
    </div>
  );
}
