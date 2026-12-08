'use client';

import React, { useEffect, useState } from 'react';
import { RefreshCw, RotateCcw } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { useToast } from '@/components/Providers';
import { ErrorState, Skeleton } from '@/components/UiPrimitives';
import { apiFetch } from '@/lib/api';

interface QueueStat {
  name: string;
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
  paused: boolean;
}

export default function AdminQueuePage() {
  const { toast } = useToast();
  const [queues, setQueues] = useState<QueueStat[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<{ queues: QueueStat[] }>('/api/admin/queues')
      .then((res) => setQueues(res.queues))
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải trạng thái hàng đợi'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleRetryFailed = async (name: string) => {
    try {
      const res = await apiFetch<{ retried: number }>(`/api/admin/queues/${name}/retry-failed`, {
        method: 'POST'
      });
      toast(`Đã đưa lại ${res.retried} job lỗi trong queue ${name}`, 'success');
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Thử lại thất bại', 'error');
    }
  };

  return (
    <AdminShell
      title="Giám sát hàng đợi BullMQ"
      subtitle="Theo dõi 7 queue chuyên biệt: inventory-import, inventory-reservation, order-delivery, reservation-expiration, report-export, notification, failed-jobs"
    >
      {error && <ErrorState message={error} onRetry={load} />}
      <div className="card">
        <div className="card-header">
          <h2 className="h3">Trạng thái thời gian thực</h2>
          <button type="button" className="btn btn-secondary btn-sm" onClick={load}>
            <RefreshCw size={14} /> Làm mới
          </button>
        </div>
        {loading ? (
          <div className="card-body">
            <Skeleton height={160} />
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Tên Queue</th>
                  <th>Waiting</th>
                  <th>Active</th>
                  <th>Delayed</th>
                  <th>Completed</th>
                  <th>Failed</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {queues.map((q) => (
                  <tr key={q.name}>
                    <td className="mono" style={{ fontWeight: 700 }}>{q.name}</td>
                    <td>{q.waiting}</td>
                    <td>{q.active}</td>
                    <td>{q.delayed}</td>
                    <td style={{ color: 'var(--brand-emerald)', fontWeight: 600 }}>{q.completed}</td>
                    <td>
                      <span className={`badge ${q.failed > 0 ? 'badge-rose' : 'badge-neutral'}`}>
                        {q.failed}
                      </span>
                    </td>
                    <td>
                      <span className={`badge ${q.paused ? 'badge-amber' : 'badge-emerald'}`}>
                        {q.paused ? 'PAUSED' : 'RUNNING'}
                      </span>
                    </td>
                    <td>
                      {q.failed > 0 && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void handleRetryFailed(q.name)}
                        >
                          <RotateCcw size={14} /> Retry failed
                        </button>
                      )}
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
