'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Server,
  Clock,
  CreditCard,
  Hourglass,
  CheckCircle2,
  ArrowRight,
  Bell
} from 'lucide-react';
import { CountryFlag } from '@/components/BrandLogo';
import { CustomerShell } from '@/components/CustomerShell';
import {
  EmptyState,
  ErrorState,
  Skeleton,
  StatusBadge
} from '@/components/UiPrimitives';
import { apiFetch, formatDateTime, formatVnd } from '@/lib/api';

interface CustomerDashboardRes {
  stats: {
    activeProxies: number;
    expiringSoonProxies: number;
    pendingPaymentOrders: number;
    pendingConfirmationOrders: number;
    completedOrders: number;
  };
  recentOrders: Array<{
    id: string;
    orderCode: string;
    country: string;
    protocol: string;
    proxyType: string;
    quantity: number;
    totalAmountVnd: number;
    status: string;
    createdAt: string;
  }>;
  notifications: Array<{
    id: string;
    title: string;
    message: string;
    createdAt: string;
  }>;
}

export default function CustomerDashboardPage() {
  const [data, setData] = useState<CustomerDashboardRes | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<CustomerDashboardRes>('/api/customer/dashboard')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải tổng quan'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <CustomerShell title="Tổng quan" subtitle="Theo dõi proxy đang hoạt động và trạng thái đơn hàng của bạn">
      {error && <ErrorState message={error} onRetry={load} />}

      {loading ? (
        <div style={{ display: 'grid', gap: 18 }}>
          <div className="grid grid-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="card kpi-card">
                <Skeleton height={16} width="60%" />
                <Skeleton height={30} width="40%" />
              </div>
            ))}
          </div>
          <Skeleton height={240} />
        </div>
      ) : (
        data && (
          <div style={{ display: 'grid', gap: 22 }}>
            <div className="grid grid-5">
              <div className="card kpi-card">
                <div className="kpi-label">
                  <span>Proxy đang sử dụng</span>
                  <Server size={16} color="var(--brand-blue)" />
                </div>
                <div className="kpi-value">{data.stats.activeProxies}</div>
              </div>
              <div className="card kpi-card">
                <div className="kpi-label">
                  <span>Proxy sắp hết hạn</span>
                  <Clock size={16} color="var(--brand-amber)" />
                </div>
                <div className="kpi-value">{data.stats.expiringSoonProxies}</div>
              </div>
              <div className="card kpi-card">
                <div className="kpi-label">
                  <span>Chờ thanh toán</span>
                  <CreditCard size={16} color="var(--brand-amber)" />
                </div>
                <div className="kpi-value">{data.stats.pendingPaymentOrders}</div>
              </div>
              <div className="card kpi-card">
                <div className="kpi-label">
                  <span>Chờ xác nhận</span>
                  <Hourglass size={16} color="var(--brand-cyan)" />
                </div>
                <div className="kpi-value">{data.stats.pendingConfirmationOrders}</div>
              </div>
              <div className="card kpi-card">
                <div className="kpi-label">
                  <span>Đơn hoàn thành</span>
                  <CheckCircle2 size={16} color="var(--brand-emerald)" />
                </div>
                <div className="kpi-value">{data.stats.completedOrders}</div>
              </div>
            </div>

            <div className="grid grid-3">
              <div className="card" style={{ gridColumn: 'span 2' }}>
                <div className="card-header">
                  <h2 className="h3">Đơn hàng gần đây</h2>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <Link href="/customer/buy" className="btn btn-primary btn-sm">
                      Mua Proxy mới
                    </Link>
                    <Link href="/customer/orders" className="btn btn-secondary btn-sm">
                      Tất cả đơn <ArrowRight size={14} />
                    </Link>
                  </div>
                </div>
                {data.recentOrders.length === 0 ? (
                  <EmptyState
                    title="Chưa có đơn hàng nào"
                    description="Bắt đầu chọn quốc gia và số lượng proxy bạn cần trong kho HanaProxy."
                    action={
                      <Link href="/customer/buy" className="btn btn-primary btn-sm">
                        Mua Proxy ngay
                      </Link>
                    }
                  />
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Mã đơn</th>
                          <th>Quốc gia</th>
                          <th>Số lượng</th>
                          <th>Tổng tiền</th>
                          <th>Trạng thái</th>
                          <th>Ngày tạo</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.recentOrders.map((o) => (
                          <tr key={o.id}>
                            <td className="mono" style={{ fontWeight: 600 }}>
                              <Link href={`/customer/orders?order=${o.id}`}>{o.orderCode}</Link>
                            </td>
                            <td>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                                <CountryFlag code={o.country} size={20} />
                                {o.country} · {o.protocol}
                              </span>
                            </td>
                            <td>{o.quantity}</td>
                            <td style={{ fontWeight: 600 }}>{formatVnd(o.totalAmountVnd)}</td>
                            <td>
                              <StatusBadge status={o.status} />
                            </td>
                            <td className="text-xs text-muted">{formatDateTime(o.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="card">
                <div className="card-header">
                  <h2 className="h3" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Bell size={17} /> Thông báo
                  </h2>
                </div>
                <div className="card-body" style={{ display: 'grid', gap: 12 }}>
                  {data.notifications.length === 0 ? (
                    <p className="text-sm text-muted" style={{ margin: 0 }}>
                      Chưa có thông báo mới. Khi đơn hàng được giao, hệ thống sẽ thông báo tại đây.
                    </p>
                  ) : (
                    data.notifications.map((n) => (
                      <div
                        key={n.id}
                        style={{
                          padding: 12,
                          borderRadius: 10,
                          background: 'var(--bg-subtle)',
                          display: 'grid',
                          gap: 4
                        }}
                      >
                        <div style={{ fontWeight: 600, fontSize: '0.88rem' }}>{n.title}</div>
                        <div className="text-xs text-muted">{n.message}</div>
                        <div className="text-xs text-muted">{formatDateTime(n.createdAt)}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )
      )}
    </CustomerShell>
  );
}
