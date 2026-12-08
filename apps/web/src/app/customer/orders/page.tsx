'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { QrCode, Download, CheckCircle2, X, Upload } from 'lucide-react';
import { CountryFlag } from '@/components/BrandLogo';
import { CustomerShell } from '@/components/CustomerShell';
import { useToast } from '@/components/Providers';
import {
  ConfirmDialog,
  CopyButton,
  EmptyState,
  ErrorState,
  Skeleton,
  StatusBadge
} from '@/components/UiPrimitives';
import { apiFetch, formatDateTime, formatVnd } from '@/lib/api';

interface OrderItem {
  id: string;
  orderCode: string;
  transferContent: string;
  country: string;
  protocol: string;
  proxyType: string;
  quantity: number;
  totalAmountVnd: number;
  status: string;
  reservationExpiresAt: string;
  createdAt: string;
  paymentSnapshot: {
    bankName?: string;
    bankAccountNumber?: string;
    bankAccountHolder?: string;
    qrImageUrl?: string | null;
    paymentInstructions?: string;
    transferContent?: string;
  };
  paymentSubmissions: Array<{
    id: string;
    transactionRef: string | null;
    status: string;
    reviewNote: string | null;
    createdAt: string;
  }>;
}

function OrdersInner() {
  const params = useSearchParams();
  const { toast } = useToast();
  const [orders, setOrders] = useState<OrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeOrder, setActiveOrder] = useState<OrderItem | null>(null);
  const [cancelTarget, setCancelTarget] = useState<OrderItem | null>(null);

  const [transactionRef, setTransactionRef] = useState('');
  const [note, setNote] = useState('');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = (openOrderId?: string | null) => {
    setLoading(true);
    setError('');
    apiFetch<{ orders: OrderItem[] }>('/api/customer/orders')
      .then((res) => {
        setOrders(res.orders);
        if (openOrderId) {
          const found = res.orders.find((o) => o.id === openOrderId);
          if (found) setActiveOrder(found);
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải đơn hàng'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load(params.get('order'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleReportPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrder) return;
    setSubmitting(true);
    try {
      const form = new FormData();
      form.append('transactionRef', transactionRef);
      form.append('note', note);
      if (proofFile) {
        form.append('proof', proofFile);
      }

      await apiFetch(`/api/customer/orders/${activeOrder.id}/report-payment`, {
        method: 'POST',
        body: form
      });

      toast(
        'Đã ghi nhận thông báo chuyển khoản! Đơn hàng chuyển sang trạng thái Chờ xác nhận tiền.',
        'success'
      );
      setTransactionRef('');
      setNote('');
      setProofFile(null);
      setActiveOrder(null);
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gửi xác nhận thanh toán thất bại', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelOrder = async () => {
    if (!cancelTarget) return;
    setSubmitting(true);
    try {
      await apiFetch(`/api/customer/orders/${cancelTarget.id}/cancel`, { method: 'POST' });
      toast(`Đã hủy đơn ${cancelTarget.orderCode} và giải phóng giữ chỗ kho`, 'info');
      setCancelTarget(null);
      setActiveOrder(null);
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Hủy đơn thất bại', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <CustomerShell
      title="Đơn hàng & Thanh toán QR"
      subtitle="Quét mã QR ngân hàng cố định, chuyển khoản đúng nội dung và bấm Tôi đã chuyển khoản"
    >
      {error && <ErrorState message={error} onRetry={() => load()} />}

      <div className="card">
        {loading ? (
          <div className="card-body" style={{ display: 'grid', gap: 12 }}>
            <Skeleton height={40} />
            <Skeleton height={40} />
          </div>
        ) : orders.length === 0 ? (
          <EmptyState
            title="Chưa có đơn hàng nào"
            description="Khi bạn đặt mua proxy, thông tin thanh toán QR và trạng thái giao hàng sẽ hiển thị tại đây."
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Mã đơn</th>
                  <th>Quốc gia / Gói</th>
                  <th>SL</th>
                  <th>Số tiền</th>
                  <th>Nội dung CK</th>
                  <th>Trạng thái</th>
                  <th>Giữ chỗ đến</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td className="mono" style={{ fontWeight: 700 }}>
                      {o.orderCode}
                    </td>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <CountryFlag code={o.country} size={20} />
                        {o.country} · {o.protocol}
                      </span>
                    </td>
                    <td>{o.quantity}</td>
                    <td style={{ fontWeight: 700 }}>{formatVnd(o.totalAmountVnd)}</td>
                    <td className="mono">{o.transferContent}</td>
                    <td>
                      <StatusBadge status={o.status} />
                    </td>
                    <td className="text-xs text-muted">{formatDateTime(o.reservationExpiresAt)}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          className={`btn btn-sm ${o.status === 'PENDING_PAYMENT' ? 'btn-primary' : 'btn-secondary'}`}
                          onClick={() => setActiveOrder(o)}
                        >
                          <QrCode size={14} />
                          <span>{o.status === 'PENDING_PAYMENT' ? 'Thanh toán QR' : 'Chi tiết'}</span>
                        </button>
                        {o.status === 'PENDING_PAYMENT' && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => setCancelTarget(o)}
                          >
                            Hủy
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Static QR Payment Checkout Modal */}
      {activeOrder && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="qr-modal-title">
          <div className="modal-panel modal-panel-lg">
            <div className="card-header">
              <div>
                <h2 id="qr-modal-title" className="h3">
                  Thanh toán đơn hàng {activeOrder.orderCode}
                </h2>
                <div className="text-xs text-muted">
                  Trạng thái hiện tại: <StatusBadge status={activeOrder.status} />
                </div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setActiveOrder(null)}
                aria-label="Đóng"
              >
                <X size={18} />
              </button>
            </div>

            <div className="card-body" style={{ display: 'grid', gap: 20 }}>
              <div className="grid grid-2" style={{ alignItems: 'start' }}>
                {/* Left: Fixed Static Bank QR Image */}
                <div
                  style={{
                    padding: 18,
                    borderRadius: 12,
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-subtle)',
                    textAlign: 'center',
                    display: 'grid',
                    gap: 12
                  }}
                >
                  {activeOrder.paymentSnapshot?.qrImageUrl ? (
                    <>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={activeOrder.paymentSnapshot.qrImageUrl}
                        alt="Mã QR chuyển khoản ngân hàng HanaProxy"
                        style={{
                          width: '100%',
                          maxWidth: 260,
                          margin: '0 auto',
                          borderRadius: 10,
                          background: '#ffffff',
                          padding: 8
                        }}
                      />
                      <a
                        href={activeOrder.paymentSnapshot.qrImageUrl}
                        download={`hanaproxy-qr-${activeOrder.orderCode}.png`}
                        className="btn btn-secondary btn-sm"
                      >
                        <Download size={14} /> Tải ảnh QR
                      </a>
                    </>
                  ) : (
                    <div className="alert alert-warning">
                      Chưa có ảnh QR ngân hàng được cấu hình.
                    </div>
                  )}
                  <p className="text-xs text-muted" style={{ margin: 0 }}>
                    Mã QR tĩnh không tự động điền số tiền/nội dung. Vui lòng nhập chính xác số tiền và nội dung chuyển khoản bên phải.
                  </p>
                </div>

                {/* Right: Snapshot Payment Details */}
                <div style={{ display: 'grid', gap: 12 }}>
                  <div className="card card-body" style={{ padding: 16, display: 'grid', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div>
                        <div className="text-xs text-muted">Ngân hàng</div>
                        <div style={{ fontWeight: 700 }}>{activeOrder.paymentSnapshot?.bankName || '—'}</div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div>
                        <div className="text-xs text-muted">Số tài khoản</div>
                        <div className="mono" style={{ fontWeight: 700, fontSize: '1.05rem' }}>
                          {activeOrder.paymentSnapshot?.bankAccountNumber || '—'}
                        </div>
                      </div>
                      {activeOrder.paymentSnapshot?.bankAccountNumber && (
                        <CopyButton value={activeOrder.paymentSnapshot.bankAccountNumber} label="Chép STK" />
                      )}
                    </div>

                    <div>
                      <div className="text-xs text-muted">Chủ tài khoản</div>
                      <div style={{ fontWeight: 700 }}>
                        {activeOrder.paymentSnapshot?.bankAccountHolder || '—'}
                      </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div>
                        <div className="text-xs text-muted">Số tiền đơn hàng</div>
                        <div style={{ fontWeight: 800, fontSize: '1.18rem', color: 'var(--brand-blue)' }}>
                          {formatVnd(activeOrder.totalAmountVnd)}
                        </div>
                      </div>
                      <CopyButton value={String(activeOrder.totalAmountVnd)} label="Chép số tiền" />
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div>
                        <div className="text-xs text-muted">Nội dung chuyển khoản duy nhất</div>
                        <div className="mono" style={{ fontWeight: 800, color: 'var(--brand-emerald)' }}>
                          {activeOrder.transferContent}
                        </div>
                      </div>
                      <CopyButton value={activeOrder.transferContent} label="Chép nội dung" />
                    </div>

                    <div className="text-xs text-muted" style={{ paddingTop: 8, borderTop: '1px solid var(--border-subtle)' }}>
                      {activeOrder.paymentSnapshot?.paymentInstructions}
                    </div>
                  </div>
                </div>
              </div>

              {activeOrder.status === 'PENDING_PAYMENT' ? (
                <form
                  onSubmit={handleReportPayment}
                  style={{
                    paddingTop: 18,
                    borderTop: '1px solid var(--border-subtle)',
                    display: 'grid',
                    gap: 14
                  }}
                >
                  <div className="grid grid-2">
                    <div className="field">
                      <label className="label" htmlFor="tx-ref">
                        Mã giao dịch ngân hàng (tùy chọn)
                      </label>
                      <input
                        id="tx-ref"
                        className="input mono"
                        placeholder="Ví dụ: FT26341..."
                        value={transactionRef}
                        onChange={(e) => setTransactionRef(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label className="label" htmlFor="tx-proof">
                        Ảnh chứng từ chuyển khoản (PNG/JPG, tùy chọn)
                      </label>
                      <input
                        id="tx-proof"
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="input"
                        onChange={(e) => setProofFile(e.target.files?.[0] ?? null)}
                      />
                    </div>
                  </div>
                  <div className="field">
                    <label className="label" htmlFor="tx-note">
                      Ghi chú thêm (nếu có)
                    </label>
                    <input
                      id="tx-note"
                      className="input"
                      placeholder="Ghi chú cho quản trị viên đối soát..."
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                    <button
                      type="submit"
                      className="btn btn-emerald btn-lg"
                      disabled={submitting}
                    >
                      {proofFile ? <Upload size={16} /> : <CheckCircle2 size={16} />}
                      <span>{submitting ? 'Đang gửi xác nhận...' : 'Tôi đã chuyển khoản'}</span>
                    </button>
                  </div>
                </form>
              ) : (
                <div className="alert alert-info">
                  {activeOrder.status === 'PAYMENT_REPORTED'
                    ? 'Bạn đã thông báo chuyển khoản. Super Admin đang kiểm tra tiền thực tế trong tài khoản ngân hàng.'
                    : activeOrder.status === 'PAID' || activeOrder.status === 'DELIVERING'
                      ? 'Thanh toán đã được xác nhận! Hệ thống đang hoàn tất bàn giao proxy.'
                      : activeOrder.status === 'COMPLETED'
                        ? 'Đơn hàng đã hoàn thành! Vui lòng mở mục "Proxy của tôi" để lấy thông tin đăng nhập.'
                        : `Trạng thái đơn hàng: ${activeOrder.status}`}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title="Hủy đơn hàng?"
        description={`Bạn có chắc muốn hủy đơn ${cancelTarget?.orderCode ?? ''}? Số proxy đang giữ chỗ sẽ được trả lại kho ngay lập tức.`}
        confirmLabel="Xác nhận hủy đơn"
        variant="danger"
        loading={submitting}
        onConfirm={() => void handleCancelOrder()}
        onCancel={() => setCancelTarget(null)}
      />
    </CustomerShell>
  );
}

export default function CustomerOrdersPage() {
  return (
    <Suspense fallback={<div style={{ padding: 32 }}>Đang tải...</div>}>
      <OrdersInner />
    </Suspense>
  );
}
