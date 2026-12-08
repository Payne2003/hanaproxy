'use client';

import React, { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { CustomerShell } from '@/components/CustomerShell';
import { EmptyState, ErrorState, Skeleton, StatusBadge } from '@/components/UiPrimitives';
import { apiFetch, formatDateTime, formatVnd } from '@/lib/api';

interface PaymentItem {
  id: string;
  transactionRef: string | null;
  note: string | null;
  proofFilePath: string | null;
  status: string;
  reviewNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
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

export default function CustomerPaymentsPage() {
  const [payments, setPayments] = useState<PaymentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<{ payments: PaymentItem[] }>('/api/customer/payments')
      .then((res) => setPayments(res.payments))
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải lịch sử thanh toán'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <CustomerShell
      title="Lịch sử thanh toán"
      subtitle="Theo dõi các lần gửi xác nhận chuyển khoản và kết quả đối soát của quản trị viên"
    >
      {error && <ErrorState message={error} onRetry={load} />}
      <div className="card">
        {loading ? (
          <div className="card-body" style={{ display: 'grid', gap: 12 }}>
            <Skeleton height={38} />
            <Skeleton height={38} />
          </div>
        ) : payments.length === 0 ? (
          <EmptyState
            title="Chưa có giao dịch thanh toán nào"
            description="Các lần xác nhận chuyển khoản QR của bạn sẽ hiển thị tại đây."
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Đơn hàng</th>
                  <th>Nội dung CK</th>
                  <th>Số tiền</th>
                  <th>Mã GD</th>
                  <th>Chứng từ</th>
                  <th>Trạng thái</th>
                  <th>Ghi chú duyệt</th>
                  <th>Thời gian</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="mono" style={{ fontWeight: 700 }}>{p.order.orderCode}</td>
                    <td className="mono">{p.order.transferContent}</td>
                    <td style={{ fontWeight: 600 }}>{formatVnd(p.order.totalAmountVnd)}</td>
                    <td className="mono">{p.transactionRef || '—'}</td>
                    <td>
                      {p.proofFilePath ? (
                        <a
                          href={`/api/customer/payments/${p.id}/proof`}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-secondary btn-sm"
                        >
                          <ExternalLink size={13} /> Xem ảnh
                        </a>
                      ) : (
                        <span className="text-xs text-muted">Không có</span>
                      )}
                    </td>
                    <td>
                      <StatusBadge status={p.status} />
                    </td>
                    <td className="text-xs text-muted">{p.reviewNote || '—'}</td>
                    <td className="text-xs text-muted">{formatDateTime(p.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </CustomerShell>
  );
}
