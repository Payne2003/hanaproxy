'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { AdminShell } from '@/components/AdminShell';
import { CountryFlag } from '@/components/BrandLogo';
import { EmptyState, ErrorState, Skeleton, StatusBadge } from '@/components/UiPrimitives';
import { apiFetch, formatDateTime, formatVnd } from '@/lib/api';

interface ImportBatchRow {
  id: string;
  country: string;
  originalFileName: string;
  protocol: string;
  proxyType: string;
  costPriceVnd: number;
  salePriceVnd: number;
  totalLines: number;
  importedCount: number;
  duplicateCount: number;
  invalidCount: number;
  status: string;
  createdAt: string;
  completedAt: string | null;
  uploadedBy: { email: string; fullName: string };
}

export default function AdminImportHistoryPage() {
  const [batches, setBatches] = useState<ImportBatchRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<{ batches: ImportBatchRow[] }>('/api/admin/imports')
      .then((res) => setBatches(res.batches))
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải lịch sử nhập'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <AdminShell title="Lịch sử nhập kho TXT" subtitle="Theo dõi toàn bộ các lô nhập proxy qua BullMQ worker">
      {error && <ErrorState message={error} onRetry={load} />}
      <div className="card">
        <div className="card-header">
          <h2 className="h3">Các lô nhập kho ({batches.length})</h2>
          <Link href="/admin/import" className="btn btn-primary btn-sm">
            Nhập kho mới
          </Link>
        </div>
        {loading ? (
          <div className="card-body">
            <Skeleton height={120} />
          </div>
        ) : batches.length === 0 ? (
          <EmptyState
            title="Chưa có lịch sử nhập kho"
            description="Tải lên file TXT đầu tiên tại mục Nhập kho TXT."
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>File</th>
                  <th>Quốc gia</th>
                  <th>Loại</th>
                  <th>Giá vốn / Bán</th>
                  <th>Tổng / Mới / Trùng / Lỗi</th>
                  <th>Trạng thái</th>
                  <th>Người nhập</th>
                  <th>Thời gian</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.id}>
                    <td className="mono text-xs">{b.originalFileName}</td>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <CountryFlag code={b.country} size={18} />
                        <strong>{b.country}</strong>
                      </span>
                    </td>
                    <td>
                      <span className="badge badge-blue">
                        {b.protocol} · {b.proxyType}
                      </span>
                    </td>
                    <td className="text-xs">
                      {formatVnd(b.costPriceVnd)} / <strong>{formatVnd(b.salePriceVnd)}</strong>
                    </td>
                    <td className="mono text-xs">
                      {b.totalLines} / <strong style={{ color: 'var(--brand-emerald)' }}>{b.importedCount}</strong> / {b.duplicateCount} / <span style={{ color: 'var(--brand-rose)' }}>{b.invalidCount}</span>
                    </td>
                    <td>
                      <StatusBadge status={b.status} />
                    </td>
                    <td className="text-xs text-muted">{b.uploadedBy.email}</td>
                    <td className="text-xs text-muted">{formatDateTime(b.createdAt)}</td>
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
