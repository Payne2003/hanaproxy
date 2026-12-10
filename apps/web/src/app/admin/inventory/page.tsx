'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Upload } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { CountryFlag } from '@/components/BrandLogo';
import { useToast } from '@/components/Providers';
import { EmptyState, ErrorState, Skeleton, StatusBadge } from '@/components/UiPrimitives';
import { apiFetch, formatDateTime, formatVnd } from '@/lib/api';

interface InventoryRow {
  id: string;
  country: string;
  host: string;
  port: number;
  ipVersion: number;
  protocol: string;
  proxyType: string;
  costPriceVnd: number;
  salePriceVnd: number;
  status: string;
  expiresAt: string | null;
  createdAt: string;
}

export default function AdminInventoryPage() {
  const { toast } = useToast();
  const [country, setCountry] = useState('');
  const [status, setStatus] = useState('');
  const [items, setItems] = useState<InventoryRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    const qs = new URLSearchParams();
    if (country) qs.set('country', country);
    if (status) qs.set('status', status);
    apiFetch<{ total: number; items: InventoryRow[] }>(`/api/admin/inventory?${qs.toString()}`)
      .then((res) => {
        setItems(res.items);
        setTotal(res.total);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải tồn kho'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [country, status]);

  const handleToggleDisable = async (item: InventoryRow) => {
    const nextStatus = item.status === 'DISABLED' ? 'AVAILABLE' : 'DISABLED';
    try {
      await apiFetch(`/api/admin/inventory/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus })
      });
      toast(`Đã chuyển trạng thái proxy sang ${nextStatus}`, 'success');
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Cập nhật thất bại', 'error');
    }
  };

  return (
    <AdminShell
      title="Kho Proxy"
      subtitle="Quản lý tồn kho theo quốc gia và trạng thái (credential được mã hóa AES-256-GCM và ẩn hoàn toàn khỏi bảng)"
    >
      {error && <ErrorState message={error} onRetry={load} />}

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 18
        }}
      >
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <input
            type="text"
            maxLength={2}
            placeholder="Mã nước (VD: US, DE)"
            className="input mono"
            style={{ width: 170, textTransform: 'uppercase' }}
            value={country}
            onChange={(e) => setCountry(e.target.value.toUpperCase())}
          />
          <select className="select" style={{ width: 180 }} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Tất cả trạng thái</option>
            {['AVAILABLE', 'RESERVED', 'DELIVERED', 'EXPIRED', 'DISABLED'].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <span className="badge badge-neutral" style={{ alignSelf: 'center' }}>
            Tổng: {total}
          </span>
        </div>

        <Link href="/admin/import" className="btn btn-primary btn-sm">
          <Upload size={15} /> Nhập thêm file TXT
        </Link>
      </div>

      <div className="card">
        {loading ? (
          <div className="card-body">
            <Skeleton height={140} />
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            title="Chưa có proxy trong kho theo bộ lọc này"
            description="Hãy tải lên file TXT chuẩn IP:PORT:USERNAME:PASSWORD tại mục Nhập kho TXT."
            action={
              <Link href="/admin/import" className="btn btn-primary btn-sm">
                Đi tới Nhập kho TXT
              </Link>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Quốc gia</th>
                  <th>Host / IP</th>
                  <th>Port</th>
                  <th>Protocol / Loại</th>
                  <th>Giá vốn</th>
                  <th>Giá bán</th>
                  <th>Hết hạn</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <CountryFlag code={item.country} size={20} />
                        <strong>{item.country}</strong>
                      </span>
                    </td>
                    <td className="mono">
                      {item.host} <span className="text-xs text-muted">(IPv{item.ipVersion})</span>
                    </td>
                    <td className="mono">{item.port}</td>
                    <td>
                      <span className="badge badge-blue">
                        {item.protocol} · {item.proxyType}
                      </span>
                    </td>
                    <td>{formatVnd(item.costPriceVnd)}</td>
                    <td style={{ fontWeight: 600 }}>{formatVnd(item.salePriceVnd)}</td>
                    <td className="text-xs text-muted">{formatDateTime(item.expiresAt)}</td>
                    <td>
                      <StatusBadge status={item.status} />
                    </td>
                    <td>
                      {(item.status === 'AVAILABLE' || item.status === 'DISABLED') && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void handleToggleDisable(item)}
                        >
                          {item.status === 'DISABLED' ? 'Mở bán' : 'Khóa'}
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
