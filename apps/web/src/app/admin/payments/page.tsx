'use client';

import React, { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, ExternalLink } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { useToast } from '@/components/Providers';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Skeleton,
  StatusBadge
} from '@/components/UiPrimitives';
import { apiFetch, formatDateTime, formatVnd } from '@/lib/api';

interface AdminPaymentRow {
  id: string;
  transactionRef: string | null;
  note: string | null;
  proofFilePath: string | null;
  status: string;
  createdAt: string;
  customer: { email: string; fullName: string };
  order: {
    id: string;
    orderCode: string;
    transferContent: string;
    country: string;
    quantity: number;
    totalAmountVnd: number;
    status: string;
  };
}

export default function AdminPaymentsPage() {
  const { toast } = useToast();
  const [payments, setPayments] = useState<AdminPaymentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [confirmTarget, setConfirmTarget] = useState<AdminPaymentRow | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminPaymentRow | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [cancelOnReject, setCancelOnReject] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<{ payments: AdminPaymentRow[] }>('/api/admin/payments')
      .then((res) => setPayments(res.payments))
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải danh sách thanh toán'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleConfirmPayment = async () => {
    if (!confirmTarget) return;
    setSubmitting(true);
    try {
      await apiFetch(`/api/admin/orders/${confirmTarget.order.id}/confirm-payment`, {
        method: 'POST',
        body: JSON.stringify({ reviewNote: 'Super Admin đã đối soát tiền thực tế trong ngân hàng' })
      });
      toast(`Đã xác nhận thanh toán cho đơn ${confirmTarget.order.orderCode}`, 'success');
      setConfirmTarget(null);
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Xác nhận thanh toán thất bại', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRejectPayment = async () => {
    if (!rejectTarget || !rejectReason.trim()) return;
    setSubmitting(true);
    try {
      await apiFetch(`/api/admin/orders/${rejectTarget.order.id}/reject-payment`, {
        method: 'POST',
        body: JSON.stringify({ reason: rejectReason.trim(), cancelOrder: cancelOnReject })
      });
      toast(`Đã từ chối xác nhận thanh toán đơn ${rejectTarget.order.orderCode}`, 'info');
      setRejectTarget(null);
      setRejectReason('');
      setCancelOnReject(false);
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Từ chối thất bại', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AdminShell
      title="Xác nhận Thanh toán thủ công"
      subtitle="Kiểm tra tiền thực tế trong tài khoản ngân hàng rồi bấm Xác nhận thanh toán"
    >
      {error && <ErrorState message={error} onRetry={load} />}

      <div className="card">
        {loading ? (
          <div className="card-body">
            <Skeleton height={120} />
          </div>
        ) : payments.length === 0 ? (
          <EmptyState
            title="Chưa có thông báo chuyển khoản nào"
            description="Khi khách hàng bấm Tôi đã chuyển khoản, đơn sẽ xuất hiện tại đây để Super Admin kiểm tra."
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Mã đơn</th>
                  <th>Khách hàng</th>
                  <th>Nội dung CK</th>
                  <th>Số tiền</th>
                  <th>Mã GD / Ghi chú</th>
                  <th>Chứng từ</th>
                  <th>Trạng thái</th>
                  <th>Thời gian</th>
                  <th>Hành động</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="mono" style={{ fontWeight: 700 }}>{p.order.orderCode}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{p.customer.fullName}</div>
                      <div className="text-xs text-muted">{p.customer.email}</div>
                    </td>
                    <td className="mono" style={{ fontWeight: 700, color: 'var(--brand-emerald)' }}>
                      {p.order.transferContent}
                    </td>
                    <td style={{ fontWeight: 700 }}>{formatVnd(p.order.totalAmountVnd)}</td>
                    <td className="text-xs">
                      <div className="mono">{p.transactionRef || '—'}</div>
                      {p.note && <div className="text-muted">{p.note}</div>}
                    </td>
                    <td>
                      {p.proofFilePath ? (
                        <a
                          href={`/api/customer/payments/${p.id}/proof`}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-secondary btn-sm"
                        >
                          <ExternalLink size={13} /> Biên lai
                        </a>
                      ) : (
                        <span className="text-xs text-muted">—</span>
                      )}
                    </td>
                    <td>
                      <StatusBadge status={p.order.status} />
                    </td>
                    <td className="text-xs text-muted">{formatDateTime(p.createdAt)}</td>
                    <td>
                      {p.order.status === 'PAYMENT_REPORTED' && (
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-emerald btn-sm"
                            onClick={() => setConfirmTarget(p)}
                          >
                            <CheckCircle2 size={14} /> Xác nhận thanh toán
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => setRejectTarget(p)}
                          >
                            <XCircle size={14} /> Từ chối
                          </button>
                        </div>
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
        open={Boolean(confirmTarget)}
        title="Xác nhận đã nhận đủ tiền?"
        description={`Xác nhận bạn đã kiểm tra tài khoản ngân hàng và nhận đủ ${confirmTarget ? formatVnd(confirmTarget.order.totalAmountVnd) : ''} với nội dung ${confirmTarget?.order.transferContent ?? ''} cho đơn ${confirmTarget?.order.orderCode ?? ''}. Sau bước này, đơn chuyển sang Đã thanh toán và sẵn sàng giao proxy.`}
        confirmLabel="Xác nhận thanh toán"
        variant="emerald"
        loading={submitting}
        onConfirm={() => void handleConfirmPayment()}
        onCancel={() => setConfirmTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(rejectTarget)}
        title="Từ chối thông báo chuyển khoản"
        description={`Nhập lý do từ chối cho đơn ${rejectTarget?.order.orderCode ?? ''}.`}
        confirmLabel="Xác nhận từ chối"
        variant="danger"
        loading={submitting}
        onConfirm={() => void handleRejectPayment()}
        onCancel={() => setRejectTarget(null)}
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <input
            className="input"
            placeholder="Ví dụ: Chưa nhận được tiền / sai số tiền chuyển khoản"
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            required
          />
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.86rem' }}>
            <input
              type="checkbox"
              checked={cancelOnReject}
              onChange={(e) => setCancelOnReject(e.target.checked)}
            />
            <span>Hủy luôn đơn hàng và trả proxy về kho khả dụng</span>
          </label>
        </div>
      </ConfirmDialog>
    </AdminShell>
  );
}
