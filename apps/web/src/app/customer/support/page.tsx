'use client';

import React, { useEffect, useState } from 'react';
import { Send } from 'lucide-react';
import { CustomerShell } from '@/components/CustomerShell';
import { useToast } from '@/components/Providers';
import { EmptyState, ErrorState, Skeleton, StatusBadge } from '@/components/UiPrimitives';
import { apiFetch, formatDateTime } from '@/lib/api';

interface Ticket {
  id: string;
  subject: string;
  category: string;
  status: string;
  orderCode: string | null;
  createdAt: string;
  messages: Array<{
    id: string;
    senderRole: string;
    body: string;
    createdAt: string;
  }>;
}

export default function CustomerSupportPage() {
  const { toast } = useToast();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [subject, setSubject] = useState('');
  const [orderCode, setOrderCode] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [replyText, setReplyText] = useState<Record<string, string>>({});

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<{ tickets: Ticket[] }>('/api/customer/support')
      .then((res) => setTickets(res.tickets))
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải phiếu hỗ trợ'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiFetch('/api/customer/support', {
        method: 'POST',
        body: JSON.stringify({ subject, orderCode: orderCode || undefined, message })
      });
      setSubject('');
      setOrderCode('');
      setMessage('');
      toast('Đã tạo phiếu hỗ trợ', 'success');
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Không thể tạo phiếu hỗ trợ', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReply = async (ticketId: string) => {
    const body = (replyText[ticketId] || '').trim();
    if (!body) return;
    try {
      await apiFetch(`/api/customer/support/${ticketId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body })
      });
      setReplyText((prev) => ({ ...prev, [ticketId]: '' }));
      toast('Đã gửi phản hồi', 'success');
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gửi phản hồi thất bại', 'error');
    }
  };

  return (
    <CustomerShell title="Hỗ trợ khách hàng" subtitle="Gửi yêu cầu kỹ thuật hoặc đối soát đơn hàng trực tiếp">
      {error && <ErrorState message={error} onRetry={load} />}

      <div className="grid grid-3" style={{ alignItems: 'start' }}>
        <div className="card card-body">
          <h2 className="h3" style={{ marginBottom: 14 }}>
            Tạo phiếu hỗ trợ mới
          </h2>
          <form onSubmit={handleCreate} style={{ display: 'grid', gap: 14 }}>
            <div className="field">
              <label className="label" htmlFor="sup-sub">Tiêu đề</label>
              <input
                id="sup-sub"
                className="input"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                required
                minLength={3}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="sup-order">Mã đơn hàng (tùy chọn)</label>
              <input
                id="sup-order"
                className="input mono"
                placeholder="HP-2026..."
                value={orderCode}
                onChange={(e) => setOrderCode(e.target.value)}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="sup-msg">Nội dung</label>
              <textarea
                id="sup-msg"
                className="textarea"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                required
                minLength={5}
              />
            </div>
            <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
              <Send size={15} />
              <span>{submitting ? 'Đang gửi...' : 'Gửi yêu cầu'}</span>
            </button>
          </form>
        </div>

        <div style={{ gridColumn: 'span 2', display: 'grid', gap: 14 }}>
          {loading ? (
            <Skeleton height={180} />
          ) : tickets.length === 0 ? (
            <div className="card">
              <EmptyState
                title="Bạn chưa có phiếu hỗ trợ nào"
                description="Nếu cần hỗ trợ về thanh toán hoặc kết nối proxy, hãy gửi yêu cầu ở biểu mẫu bên cạnh."
              />
            </div>
          ) : (
            tickets.map((t) => (
              <div key={t.id} className="card">
                <div className="card-header">
                  <div>
                    <div style={{ fontWeight: 700 }}>{t.subject}</div>
                    <div className="text-xs text-muted">
                      {t.orderCode ? `Đơn ${t.orderCode} · ` : ''}
                      Tạo lúc {formatDateTime(t.createdAt)}
                    </div>
                  </div>
                  <StatusBadge status={t.status} />
                </div>
                <div className="card-body" style={{ display: 'grid', gap: 10 }}>
                  {t.messages.map((m) => (
                    <div
                      key={m.id}
                      style={{
                        padding: 12,
                        borderRadius: 10,
                        background:
                          m.senderRole === 'SUPER_ADMIN' ? 'var(--brand-blue-soft)' : 'var(--bg-subtle)'
                      }}
                    >
                      <div className="text-xs text-muted" style={{ marginBottom: 4 }}>
                        <strong>{m.senderRole === 'SUPER_ADMIN' ? 'HanaProxy Support' : 'Bạn'}</strong> ·{' '}
                        {formatDateTime(m.createdAt)}
                      </div>
                      <div className="text-sm">{m.body}</div>
                    </div>
                  ))}
                  {t.status !== 'CLOSED' && (
                    <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                      <input
                        className="input"
                        placeholder="Nhập phản hồi..."
                        value={replyText[t.id] || ''}
                        onChange={(e) => setReplyText((prev) => ({ ...prev, [t.id]: e.target.value }))}
                      />
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => void handleReply(t.id)}
                      >
                        Gửi
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </CustomerShell>
  );
}
