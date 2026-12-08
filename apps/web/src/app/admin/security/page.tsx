'use client';

import React, { useEffect, useState } from 'react';
import { ShieldCheck, Trash2 } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { useToast } from '@/components/Providers';
import { ErrorState, Skeleton } from '@/components/UiPrimitives';
import { apiFetch, formatDateTime } from '@/lib/api';

interface SecurityOverview {
  currentSessionId: string;
  mfaEnabled: boolean;
  mfaVerified: boolean;
  reauthValid: boolean;
  superAdminCount: number;
  activeSessions: Array<{
    id: string;
    ipAddress: string | null;
    userAgent: string | null;
    mfaVerifiedAt: string | null;
    createdAt: string;
    expiresAt: string;
  }>;
  recentSecurityEvents: Array<{
    id: string;
    action: string;
    ipAddress: string | null;
    createdAt: string;
  }>;
}

export default function AdminSecurityPage() {
  const { toast } = useToast();
  const [data, setData] = useState<SecurityOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<SecurityOverview>('/api/admin/security')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải trạng thái bảo mật'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleRevoke = async (id: string) => {
    try {
      await apiFetch(`/api/auth/sessions/${id}`, { method: 'DELETE' });
      toast('Đã thu hồi phiên quản trị', 'success');
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Thu hồi thất bại', 'error');
    }
  };

  return (
    <AdminShell
      title="Bảo mật Super Admin & MFA"
      subtitle="Quản lý trạng thái xác thực đa yếu tố TOTP, danh sách phiên quản trị và sự kiện bảo mật gần đây"
    >
      {error && <ErrorState message={error} onRetry={load} />}
      {loading ? (
        <Skeleton height={200} />
      ) : (
        data && (
          <div style={{ display: 'grid', gap: 22 }}>
            <div className="grid grid-3">
              <div className="card kpi-card">
                <span className="kpi-label">Trạng thái TOTP MFA</span>
                <span className="kpi-value" style={{ color: 'var(--brand-emerald)' }}>
                  {data.mfaEnabled ? 'Đã kích hoạt' : 'Chưa kích hoạt'}
                </span>
              </div>
              <div className="card kpi-card">
                <span className="kpi-label">Số tài khoản Super Admin</span>
                <span className="kpi-value">{data.superAdminCount}</span>
              </div>
              <div className="card kpi-card">
                <span className="kpi-label">Phiên quản trị đang mở</span>
                <span className="kpi-value">{data.activeSessions.length}</span>
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <h2 className="h3" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <ShieldCheck size={18} color="var(--brand-emerald)" /> Phiên đăng nhập Super Admin
                </h2>
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Thiết bị</th>
                      <th>IP</th>
                      <th>Xác thực MFA</th>
                      <th>Đăng nhập lúc</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.activeSessions.map((s) => (
                      <tr key={s.id}>
                        <td className="text-sm">
                          {s.id === data.currentSessionId && (
                            <span className="badge badge-emerald" style={{ marginRight: 8 }}>
                              Hiện tại
                            </span>
                          )}
                          {s.userAgent?.slice(0, 60) || 'Browser'}
                        </td>
                        <td className="mono text-xs">{s.ipAddress || '—'}</td>
                        <td className="text-xs">{formatDateTime(s.mfaVerifiedAt)}</td>
                        <td className="text-xs text-muted">{formatDateTime(s.createdAt)}</td>
                        <td>
                          {s.id !== data.currentSessionId && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => void handleRevoke(s.id)}
                            >
                              <Trash2 size={14} /> Thu hồi
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <h2 className="h3">Sự kiện bảo mật gần đây</h2>
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Sự kiện</th>
                      <th>IP</th>
                      <th>Thời gian</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentSecurityEvents.map((e) => (
                      <tr key={e.id}>
                        <td>
                          <span className="badge badge-blue mono">{e.action}</span>
                        </td>
                        <td className="mono text-xs">{e.ipAddress || '—'}</td>
                        <td className="text-xs text-muted">{formatDateTime(e.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )
      )}
    </AdminShell>
  );
}
