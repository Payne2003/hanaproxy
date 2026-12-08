'use client';

import React, { useEffect, useState } from 'react';
import { Truck, CheckCircle2 } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { CountryFlag } from '@/components/BrandLogo';
import { useToast } from '@/components/Providers';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Skeleton,
  StatusBadge
} from '@/components/UiPrimitives';
import { apiFetch, formatDateTime, formatVnd } from '@/lib/api';

interface DeliveryOrder {
  id: string;
  orderCode: string;
  country: string;
  protocol: string;
  proxyType: string;
  quantity: number;
  totalAmountVnd: number;
  status: string;
  paidAt: string | null;
  customer: { email: string; fullName: string };
}

export default function AdminDeliveryPage() {
  const { toast } = useToast();
  const [orders, setOrders] = useState<DeliveryOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [target, setTarget] = useState<DeliveryOrder | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = () => {
    setLoading(true);
    setError('');
    Promise.all([
      apiFetch<{ orders: DeliveryOrder[] }>('/api/admin/orders?status=PAID'),
      apiFetch<{ orders: DeliveryOrder[] }>('/api/admin/orders?status=DELIVERING')
    ])
      .then(([paidRes, delRes]) => setOrders([...paidRes.orders, ...delRes.orders]))
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải danh sách chờ giao'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleConfirmDelivery = async () => {
    if (!target) return;
    setSubmitting(true);
    try {
      await apiFetch(`/api/admin/orders/${target.id}/confirm-delivery`, { method: 'POST' });
      toast(
        `Đã xác nhận giao Proxy cho đơn ${target.orderCode}! Worker order-delivery đang bàn giao nguyên tử.`,
        'success'
      );
      setTarget(null);
      window.setTimeout(load, 800);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Giao proxy thất bại', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AdminShell
      title="Xác nhận giao Proxy"
      subtitle="Các đơn hàng đã xác nhận nhận tiền (PAID) sẵn sàng cấp proxy nguyên tử vào tài khoản khách hàng"
    >
      {error && <ErrorState message={error} onRetry={load} />}

      <div className="card">
        {loading ? (
          <div className="card-body">
            <Skeleton height={120} />
          </div>
        ) : orders.length === 0 ? (
          <EmptyState
            title="Không có đơn nào đang chờ giao Proxy"
            description="Sau khi Super Admin bấm Xác nhận thanh toán ở mục Xác nhận tiền, đơn hàng sẽ xuất hiện tại đây."
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Mã đơn</th>
                  <th>Khách hàng</th>
                  <th>Quốc gia & Gói</th>
                  <th>Số lượng</th>
                  <th>Giá trị</th>
                  <th>Đã duyệt tiền lúc</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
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
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <CountryFlag code={o.country} size={20} />
                        {o.country} · {o.protocol} · {o.proxyType}
                      </span>
                    </td>
                    <td style={{ fontWeight: 700 }}>{o.quantity}</td>
                    <td style={{ fontWeight: 600 }}>{formatVnd(o.totalAmountVnd)}</td>
                    <td className="text-xs text-muted">{formatDateTime(o.paidAt)}</td>
                    <td>
                      <StatusBadge status={o.status} />
                    </td>
                    <td>
                      {o.status === 'PAID' ? (
                        <button
                          type="button"
                          className="btn btn-emerald btn-sm"
                          onClick={() => setTarget(o)}
                        >
                          <Truck size={14} /> Xác nhận giao Proxy
                        </button>
                      ) : (
                        <span className="badge badge-cyan">
                          <CheckCircle2 size={13} /> Đang bàn giao...
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(target)}
        title="Xác nhận giao Proxy cho khách hàng?"
        description={`Hệ thống sẽ bàn giao nguyên tử ${target?.quantity ?? 0} proxy ${target?.country ?? ''} từ kho giữ chỗ sang tài khoản ${target?.customer.email ?? ''} (đơn ${target?.orderCode ?? ''}). Thao tác này có idempotency key chống giao trùng.`}
        confirmLabel="Xác nhận giao Proxy"
        variant="emerald"
        loading={submitting}
        onConfirm={() => void handleConfirmDelivery()}
        onCancel={() => setTarget(null)}
      />
    </AdminShell>
  );
}
