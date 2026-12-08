'use client';

import React, { useEffect, useState } from 'react';
import { Trash2, ShieldCheck } from 'lucide-react';
import { CustomerShell } from '@/components/CustomerShell';
import { useToast } from '@/components/Providers';
import { ErrorState, Skeleton } from '@/components/UiPrimitives';
import { apiFetch, formatDateTime } from '@/lib/api';

interface SessionRow {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
}

export default function CustomerSecurityPage() {
  const { toast } = useToast();
  const [currentId, setCurrentId] = useState('');
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<{ currentSessionId: string; sessions: SessionRow[] }>('/api/auth/sessions')
      .then((res) => {
        setCurrentId(res.currentSessionId);
        setSessions(res.sessions);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải danh sách phiên'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleRevoke = async (id: string) => {
    try {
      await apiFetch(`/api/auth/sessions/${id}`, { method: 'DELETE' });
      toast('Đã thu hồi phiên đăng nhập', 'success');
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Thu hồi thất bại', 'error');
    }
  };

  const handleRevokeOthers = async () => {
    try {
      const res = await apiFetch<{ revokedCount: number }>('/api/auth/sessions/revoke-others', {
        method: 'POST'
      });
      toast(`Đã đăng xuất ${res.revokedCount} thiết bị khác`, 'success');
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Thao tác thất bại', 'error');
    }
  };

  return (
    <CustomerShell
      title="Bảo mật & Phiên đăng nhập"
      subtitle="Quản lý các thiết bị đang giữ phiên đăng nhập HanaProxy của bạn"
    >
      {error && <ErrorState message={error} onRetry={load} />}

      <div className="card">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={18} color="var(--brand-emerald)" />
            <h2 className="h3">Phiên hoạt động ({sessions.length})</h2>
          </div>
          {sessions.length > 1 && (
            <button type="button" className="btn btn-danger btn-sm" onClick={handleRevokeOthers}>
              Thu hồi tất cả phiên khác
            </button>
          )}
        </div>

        {loading ? (
          <div className="card-body">
            <Skeleton height={80} />
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Thiết bị / Trình duyệt</th>
                  <th>Địa chỉ IP</th>
                  <th>Đăng nhập lúc</th>
                  <th>Hết hạn</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => {
                  const isCurrent = s.id === currentId;
                  return (
                    <tr key={s.id}>
                      <td className="text-sm">
                        {isCurrent && (
                          <span className="badge badge-emerald" style={{ marginRight: 8 }}>
                            Phiên hiện tại
                          </span>
                        )}
                        <span className="text-muted">{s.userAgent?.slice(0, 64) || 'Trình duyệt'}</span>
                      </td>
                      <td className="mono text-xs">{s.ipAddress || '—'}</td>
                      <td className="text-xs text-muted">{formatDateTime(s.createdAt)}</td>
                      <td className="text-xs text-muted">{formatDateTime(s.expiresAt)}</td>
                      <td>
                        {!isCurrent && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => void handleRevoke(s.id)}
                          >
                            <Trash2 size={14} /> Thu hồi
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </CustomerShell>
  );
}
