'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  Box,
  Database,
  Upload,
  History,
  ClipboardList,
  CheckCircle,
  Truck,
  Users,
  TrendingUp,
  LifeBuoy,
  Cpu,
  Settings,
  FileText,
  ShieldAlert,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  Menu
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { useAuth } from './Providers';
import { Skeleton, ThemeToggle } from './UiPrimitives';

const ADMIN_MENU = [
  { href: '/admin/dashboard', label: 'Tổng quan Admin', icon: Activity },
  { href: '/admin/products', label: 'Sản phẩm & Giá', icon: Box },
  { href: '/admin/inventory', label: 'Kho Proxy', icon: Database },
  { href: '/admin/import', label: 'Nhập kho TXT', icon: Upload },
  { href: '/admin/import-history', label: 'Lịch sử nhập', icon: History },
  { href: '/admin/orders', label: 'Đơn hàng', icon: ClipboardList },
  { href: '/admin/payments', label: 'Xác nhận tiền', icon: CheckCircle },
  { href: '/admin/delivery', label: 'Giao Proxy', icon: Truck },
  { href: '/admin/customers', label: 'Khách hàng', icon: Users },
  { href: '/admin/revenue', label: 'Doanh thu & Lãi', icon: TrendingUp },
  { href: '/admin/support', label: 'Hỗ trợ', icon: LifeBuoy },
  { href: '/admin/queue', label: 'Hàng đợi BullMQ', icon: Cpu },
  { href: '/admin/settings', label: 'Cấu hình QR & NH', icon: Settings },
  { href: '/admin/audit-logs', label: 'Nhật ký Audit', icon: FileText },
  { href: '/admin/security', label: 'Bảo mật & MFA', icon: ShieldAlert }
];

export function AdminShell({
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
  const { user, session, loading, logout } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
      return;
    }
    if (user.role !== 'SUPER_ADMIN') {
      router.replace('/customer/dashboard');
      return;
    }
    if (!session?.mfaVerified) {
      router.replace(`/login?mfa=required&next=${encodeURIComponent(pathname)}`);
    }
  }, [loading, user, session, pathname, router]);

  if (loading || !user || user.role !== 'SUPER_ADMIN' || !session?.mfaVerified) {
    return (
      <div style={{ padding: 40, maxWidth: 960, margin: '0 auto', display: 'grid', gap: 16 }}>
        <Skeleton height={44} width="35%" />
        <Skeleton height={180} />
      </div>
    );
  }

  return (
    <div className="portal-shell">
      <div
        className={`mobile-backdrop ${mobileOpen ? 'open' : ''}`}
        onClick={() => setMobileOpen(false)}
      />

      <aside
        className={`portal-sidebar ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}
        style={{ background: '#040814' }}
      >
        <div className="portal-sidebar-header">
          <Link href="/admin/dashboard" aria-label="HanaProxy Super Admin">
            <BrandLogo compact={collapsed} inverse />
          </Link>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ color: '#94a3b8', padding: 6 }}
            onClick={() => setCollapsed((v) => !v)}
            aria-label="Thu gọn sidebar quản trị"
          >
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
        </div>

        <div style={{ padding: '12px 14px 4px' }}>
          {!collapsed && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="badge badge-cyan">SUPER ADMIN</span>
            </div>
          )}
        </div>

        <nav className="portal-nav" aria-label="Menu quản trị">
          {ADMIN_MENU.map((item) => {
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
                <Icon size={17} style={{ flexShrink: 0 }} />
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
            <LogOut size={17} style={{ flexShrink: 0 }} />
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
              aria-label="Mở menu quản trị"
            >
              <Menu size={20} />
            </button>
            <div>
              <h1 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 700 }}>{title}</h1>
              {subtitle && <div className="text-xs text-muted">{subtitle}</div>}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span className="badge badge-emerald">MFA Đã xác thực</span>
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
