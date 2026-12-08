'use client';

import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { CountryFlag } from '@/components/BrandLogo';
import { useToast } from '@/components/Providers';
import { ErrorState, Skeleton, StatusBadge } from '@/components/UiPrimitives';
import { apiFetch, formatDateTime, formatVnd } from '@/lib/api';

interface RevenueRes {
  totals: {
    totalRevenueVnd: number;
    totalCostVnd: number;
    totalGrossProfitVnd: number;
    marginPercent: number;
  };
  byCountry: Array<{
    country: string;
    completedOrders: number;
    proxiesSold: number;
    revenueVnd: number;
    costVnd: number;
    grossProfitVnd: number;
    marginPercent: number;
  }>;
  recentExports: Array<{
    id: string;
    exportType: string;
    status: string;
    createdAt: string;
  }>;
}

export default function AdminRevenuePage() {
  const { toast } = useToast();
  const [data, setData] = useState<RevenueRes | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<RevenueRes>('/api/admin/revenue')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải báo cáo doanh thu'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleRequestExport = async () => {
    setExporting(true);
    try {
      await apiFetch('/api/admin/revenue/export', { method: 'POST' });
      toast('Đã đưa yêu cầu xuất CSV vào hàng đợi BullMQ report-export', 'success');
      window.setTimeout(load, 1500);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Xuất báo cáo thất bại', 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <AdminShell
      title="Doanh thu, Giá vốn & Lợi nhuận gộp"
      subtitle="Tổng hợp trực tiếp từ các đơn hàng hoàn thành (COMPLETED) theo 5 quốc gia"
    >
      {error && <ErrorState message={error} onRetry={load} />}
      {loading ? (
        <Skeleton height={220} />
      ) : (
        data && (
          <div style={{ display: 'grid', gap: 22 }}>
            <div className="grid grid-4">
              <div className="card kpi-card">
                <span className="kpi-label">Tổng doanh thu</span>
                <span className="kpi-value">{formatVnd(data.totals.totalRevenueVnd)}</span>
              </div>
              <div className="card kpi-card">
                <span className="kpi-label">Tổng giá vốn</span>
                <span className="kpi-value">{formatVnd(data.totals.totalCostVnd)}</span>
              </div>
              <div className="card kpi-card">
                <span className="kpi-label">Lợi nhuận gộp</span>
                <span className="kpi-value" style={{ color: 'var(--brand-emerald)' }}>
                  {formatVnd(data.totals.totalGrossProfitVnd)}
                </span>
              </div>
              <div className="card kpi-card">
                <span className="kpi-label">Biên lợi nhuận gộp</span>
                <span className="kpi-value">{data.totals.marginPercent}%</span>
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <h2 className="h3">Phân tích theo 5 quốc gia</h2>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={exporting}
                  onClick={() => void handleRequestExport()}
                >
                  <Download size={15} /> {exporting ? 'Đang tạo...' : 'Xuất CSV (BullMQ)'}
                </button>
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Quốc gia</th>
                      <th>Đơn hoàn thành</th>
                      <th>Proxy đã bán</th>
                      <th>Doanh thu</th>
                      <th>Giá vốn</th>
                      <th>Lợi nhuận gộp</th>
                      <th>Biên lãi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byCountry.map((r) => (
                      <tr key={r.country}>
                        <td>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
                            <CountryFlag code={r.country} size={20} />
                            {r.country}
                          </span>
                        </td>
                        <td>{r.completedOrders}</td>
                        <td>{r.proxiesSold}</td>
                        <td style={{ fontWeight: 600 }}>{formatVnd(r.revenueVnd)}</td>
                        <td>{formatVnd(r.costVnd)}</td>
                        <td style={{ fontWeight: 700, color: 'var(--brand-emerald)' }}>
                          {formatVnd(r.grossProfitVnd)}
                        </td>
                        <td>{r.marginPercent}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {data.recentExports.length > 0 && (
              <div className="card">
                <div className="card-header">
                  <h2 className="h3">Lịch sử xuất báo cáo CSV</h2>
                </div>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Loại</th>
                        <th>Trạng thái</th>
                        <th>Thời gian</th>
                        <th>Tải xuống</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recentExports.map((e) => (
                        <tr key={e.id}>
                          <td className="mono text-xs">{e.id.slice(0, 8)}</td>
                          <td>{e.exportType}</td>
                          <td>
                            <StatusBadge status={e.status} />
                          </td>
                          <td className="text-xs text-muted">{formatDateTime(e.createdAt)}</td>
                          <td>
                            {e.status === 'COMPLETED' && (
                              <a
                                href={`/api/admin/exports/${e.id}/download`}
                                className="btn btn-secondary btn-sm"
                              >
                                <Download size={14} /> Tải CSV
                              </a>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )
      )}
    </AdminShell>
  );
}
