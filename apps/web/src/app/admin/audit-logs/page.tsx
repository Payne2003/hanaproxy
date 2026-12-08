'use client';

import React, { useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { EmptyState, ErrorState, Skeleton } from '@/components/UiPrimitives';
import { apiFetch, formatDateTime } from '@/lib/api';

interface AuditRow {
  id: string;
  actorRole: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  ipAddress: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  actor: { email: string; fullName: string } | null;
}

export default function AdminAuditLogsPage() {
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<{ logs: AuditRow[] }>('/api/admin/audit-logs?limit=150')
      .then((res) => setLogs(res.logs))
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải Audit Logs'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <AdminShell
      title="Nhật ký Kiểm toán (Audit Logs)"
      subtitle="Ghi nhận toàn bộ thao tác đăng nhập, xác nhận thanh toán, giao proxy, nhập kho và thay đổi cấu hình QR/ngân hàng (tự động che bí mật)"
    >
      {error && <ErrorState message={error} onRetry={load} />}
      <div className="card">
        {loading ? (
          <div className="card-body">
            <Skeleton height={160} />
          </div>
        ) : logs.length === 0 ? (
          <EmptyState title="Chưa có bản ghi audit nào" description="Các hành động hệ thống sẽ được ghi lại tự động tại đây." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Thời gian</th>
                  <th>Hành động</th>
                  <th>Tài khoản</th>
                  <th>Tài nguyên</th>
                  <th>IP</th>
                  <th>Chi tiết</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="text-xs text-muted">{formatDateTime(l.createdAt)}</td>
                    <td>
                      <span className="badge badge-blue mono">{l.action}</span>
                    </td>
                    <td className="text-xs">
                      {l.actor ? l.actor.email : l.actorRole || 'SYSTEM'}
                    </td>
                    <td className="mono text-xs">
                      {l.resourceType}
                      {l.resourceId ? `:${l.resourceId.slice(0, 8)}` : ''}
                    </td>
                    <td className="mono text-xs">{l.ipAddress || '—'}</td>
                    <td className="mono text-xs text-muted" style={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {JSON.stringify(l.metadata)}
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
