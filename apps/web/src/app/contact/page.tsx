'use client';

import React, { useState } from 'react';
import { Send, CheckCircle2 } from 'lucide-react';
import { PublicShell } from '@/components/PublicShell';
import { useToast } from '@/components/Providers';
import { apiFetch } from '@/lib/api';

export default function ContactPage() {
  const { toast } = useToast();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sentId, setSentId] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiFetch<{ ok: boolean; ticket: { id: string } }>('/api/public/contact', {
        method: 'POST',
        body: JSON.stringify({ fullName, email, subject, message })
      });
      setSentId(res.ticket.id);
      setFullName('');
      setEmail('');
      setSubject('');
      setMessage('');
      toast('Đã gửi yêu cầu hỗ trợ thành công', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gửi liên hệ thất bại', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PublicShell>
      <div className="container" style={{ paddingTop: 48, maxWidth: 880 }}>
        <h1 className="h1" style={{ fontSize: 'clamp(1.8rem, 3vw, 2.4rem)' }}>
          Liên Hệ & Hỗ Trợ Kỹ Thuật
        </h1>
        <p className="text-muted" style={{ marginTop: 8 }}>
          Gửi yêu cầu trực tiếp đến đội ngũ vận hành HanaProxy. Nếu bạn đã đăng nhập, bạn cũng có thể theo dõi phiếu hỗ trợ ngay tại Customer Portal.
        </p>

        <div className="card card-body" style={{ marginTop: 28 }}>
          {sentId && (
            <div className="alert alert-success" style={{ marginBottom: 20 }}>
              <CheckCircle2 size={20} color="var(--brand-emerald)" />
              <div>
                Yêu cầu của bạn đã được ghi nhận với mã phiếu <code className="mono">{sentId.slice(0, 8).toUpperCase()}</code>. Đội ngũ quản trị sẽ phản hồi qua email của bạn sớm nhất.
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 16 }}>
            <div className="grid grid-2">
              <div className="field">
                <label className="label" htmlFor="c-name">
                  Họ và tên
                </label>
                <input
                  id="c-name"
                  className="input"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                  minLength={2}
                />
              </div>
              <div className="field">
                <label className="label" htmlFor="c-email">
                  Email liên hệ
                </label>
                <input
                  id="c-email"
                  type="email"
                  className="input"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="field">
              <label className="label" htmlFor="c-subject">
                Tiêu đề
              </label>
              <input
                id="c-subject"
                className="input"
                placeholder="Ví dụ: Tư vấn mua số lượng lớn Proxy US/JP"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                required
                minLength={3}
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="c-msg">
                Nội dung chi tiết
              </label>
              <textarea
                id="c-msg"
                className="textarea"
                rows={5}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                required
                minLength={10}
              />
            </div>

            <div>
              <button type="submit" className="btn btn-primary btn-lg" disabled={submitting}>
                <Send size={16} />
                <span>{submitting ? 'Đang gửi...' : 'Gửi yêu cầu hỗ trợ'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </PublicShell>
  );
}
