'use client';

import React, { useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { useToast } from '@/components/Providers';
import { EmptyState, ErrorState, Skeleton, StatusBadge } from '@/components/UiPrimitives';
import { apiFetch, formatDateTime } from '@/lib/api';

interface AdminTicket {
  id: string;
  email: string;
  fullName: string;
  subject: string;
  category: string;
  status: string;
  orderCode: string | null;
  createdAt: string;
  messages: Array<{ id: string; senderRole: string; body: string; createdAt: string }>;
}

export default function AdminSupportPage() {
  const { toast } = useToast();
  const [tickets, setTickets] = useState<AdminTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [replyText, setReplyText] = useState<Record<string, string>>({});

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<{ tickets: AdminTicket[] }>('/api/admin/support')
      .then((res) => setTickets(res.tickets))
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải danh sách hỗ trợ'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleReply = async (ticketId: string) => {
    const body = (replyText[ticketId] || '').trim();
    if (!body) return;
    try {
      await apiFetch(`/api/admin/support/${ticketId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body })
      });
      setReplyText((prev) => ({ ...prev, [ticketId]: '' }));
      toast('Đã gửi phản hồi cho khách hàng', 'success');
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gửi phản hồi thất bại', 'error');
    }
  };

  const handleStatus = async (ticketId: string, status: string) => {
    try {
      await apiFetch(`/api/admin/support/${ticketId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status })
      });
      toast(`Đã chuyển trạng thái phiếu sang ${status}`, 'success');
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Cập nhật thất bại', 'error');
    }
  };

  return (
    <AdminShell title="Hỗ trợ khách hàng" subtitle="Phản hồi phiếu hỗ trợ và yêu cầu liên hệ từ khách hàng">
      {error && <ErrorState message={error} onRetry={load} />}
      {loading ? (
        <Skeleton height={160} />
      ) : tickets.length === 0 ? (
        <div className="card">
          <EmptyState title="Chưa có phiếu hỗ trợ nào" description="Các yêu cầu từ /contact hoặc Customer Portal sẽ hiển thị tại đây." />
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          {tickets.map((t) => (
            <div key={t.id} className="card">
              <div className="card-header">
                <div>
                  <div style={{ fontWeight: 700 }}>{t.subject}</div>
                  <div className="text-xs text-muted">
                    {t.fullName} ({t.email}) {t.orderCode ? `· Đơn ${t.orderCode}` : ''} · {formatDateTime(t.createdAt)}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <StatusBadge status={t.status} />
                  <select
                    className="select"
                    style={{ width: 150, padding: '6px 10px', fontSize: '0.82rem' }}
                    value={t.status}
                    onChange={(e) => void handleStatus(t.id, e.target.value)}
                  >
                    <option value="OPEN">OPEN</option>
                    <option value="IN_PROGRESS">IN_PROGRESS</option>
                    <option value="RESOLVED">RESOLVED</option>
                    <option value="CLOSED">CLOSED</option>
                  </select>
                </div>
              </div>
              <div className="card-body" style={{ display: 'grid', gap: 10 }}>
                {t.messages.map((m) => (
                  <div
                    key={m.id}
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      background: m.senderRole === 'SUPER_ADMIN' ? 'var(--brand-blue-soft)' : 'var(--bg-subtle)'
                    }}
                  >
                    <div className="text-xs text-muted" style={{ marginBottom: 4 }}>
                      <strong>{m.senderRole}</strong> · {formatDateTime(m.createdAt)}
                    </div>
                    <div className="text-sm">{m.body}</div>
                  </div>
                ))}
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="input"
                    placeholder="Nhập câu trả lời của Super Admin..."
                    value={replyText[t.id] || ''}
                    onChange={(e) => setReplyText((prev) => ({ ...prev, [t.id]: e.target.value }))}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void handleReply(t.id)}
                  >
                    Trả lời
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </AdminShell>
  );
}
