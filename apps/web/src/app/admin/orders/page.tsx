'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { AdminShell } from '@/components/AdminShell';
import { CountryFlag } from '@/components/BrandLogo';
import { EmptyState, ErrorState, Skeleton, StatusBadge } from '@/components/UiPrimitives';
import { apiFetch, formatDateTime, formatVnd } from '@/lib/api';

interface AdminOrder {
  id: string;
  orderCode: string;
  transferContent: string;
  country: string;
  protocol: string;
  proxyType: string;
  quantity: number;
  totalCostVnd: number;
  totalAmountVnd: number;
  status: string;
  createdAt: string;
  customer: { email: string; fullName: string };
}

const STATUSES = [
  '',
  'PENDING_PAYMENT',
  'PAYMENT_REPORTED',
  'PAID',
  'DELIVERING',
  'COMPLETED',
  'CANCELLED',
  'EXPIRED'
];

export default function AdminOrdersPage() {
  const [status, setStatus] = useState('');
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    const qs = status ? `?status=${status}` : '';
    apiFetch<{ orders: AdminOrder[] }>(`/api/admin/orders${qs}`)
      .then((res) => setOrders(res.orders))
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải đơn hàng'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  return (
    <AdminShell title="Quản lý Đơn hàng" subtitle="Theo dõi toàn bộ vòng đời đơn hàng và lợi nhuận theo đơn">
      {error && <ErrorState message={error} onRetry={load} />}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 18 }}>
        {STATUSES.map((s) => (
          <button
            key={s || 'ALL'}
            type="button"
            onClick={() => setStatus(s)}
            className={`btn btn-sm ${status === s ? 'btn-primary' : 'btn-secondary'}`}
          >
            {s || 'Tất cả'}
          </button>
        ))}
      </div>

      <div className="card">
        {loading ? (
          <div className="card-body">
            <Skeleton height={120} />
          </div>
        ) : orders.length === 0 ? (
          <EmptyState title="Chưa có đơn hàng nào" description="Đơn hàng của khách hàng sẽ xuất hiện tại đây." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Mã đơn</th>
                  <th>Khách hàng</th>
                  <th>Quốc gia / SL</th>
                  <th>Nội dung CK</th>
                  <th>Doanh thu</th>
                  <th>Lãi gộp</th>
                  <th>Trạng thái</th>
                  <th>Tạo lúc</th>
                  <th>Xử lý</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td className="mono" style={{ fontWeight: 700 }}>{o.orderCode}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{o.customer.fullName}</div>
                      <div className="text-xs text-muted">{o.customer.email}</div>
                    </td>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <CountryFlag code={o.country} size={18} />
                        {o.country} × {o.quantity}
                      </span>
                    </td>
                    <td className="mono">{o.transferContent}</td>
                    <td style={{ fontWeight: 600 }}>{formatVnd(o.totalAmountVnd)}</td>
                    <td style={{ color: 'var(--brand-emerald)', fontWeight: 600 }}>
                      {formatVnd(o.totalAmountVnd - o.totalCostVnd)}
                    </td>
                    <td>
                      <StatusBadge status={o.status} />
                    </td>
                    <td className="text-xs text-muted">{formatDateTime(o.createdAt)}</td>
                    <td>
                      {o.status === 'PAYMENT_REPORTED' && (
                        <Link href="/admin/payments" className="btn btn-primary btn-sm">
                          Duyệt tiền
                        </Link>
                      )}
                      {o.status === 'PAID' && (
                        <Link href="/admin/delivery" className="btn btn-emerald btn-sm">
                          Giao Proxy
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AdminShell>
  );
}
