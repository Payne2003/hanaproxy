'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Users,
  TrendingUp,
  Database,
  Clock,
  CheckCircle2,
  Truck,
  AlertTriangle,
  Activity,
  Upload
} from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { CountryFlag } from '@/components/BrandLogo';
import { ErrorState, Skeleton } from '@/components/UiPrimitives';
import { apiFetch, formatVnd } from '@/lib/api';

interface AdminDashboardRes {
  kpis: {
    totalCustomers: number;
    totalRevenueVnd: number;
    totalCostVnd: number;
    grossProfitVnd: number;
    totalAvailableInventory: number;
    pendingPaymentOrders: number;
    pendingConfirmationOrders: number;
    pendingDeliveryOrders: number;
    completedOrders: number;
    expiredProxies: number;
  };
  inventoryByCountry: Array<{
    country: string;
    available: number;
    reserved: number;
    delivered: number;
    expired: number;
    disabled: number;
  }>;
  queues: Array<{
    name: string;
    waiting: number;
    active: number;
    completed: number;
    failed: number;
    delayed: number;
  }>;
  paymentConfigured: boolean;
  proxy6Status?: {
    configured: boolean;
    connected: boolean;
    balance: string | null;
    currency: string | null;
    maskedKey: string | null;
    error: string | null;
  };
  serverHealth: {
    status: string;
    database: string;
    redis: string;
    uptimeSeconds: number;
    memoryRssMb: number;
    heapUsedMb: number;
    loadAvg1m: number;
    nodeVersion: string;
  };
}

export default function AdminDashboardPage() {
  const [data, setData] = useState<AdminDashboardRes | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<AdminDashboardRes>('/api/admin/dashboard')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải Admin Dashboard'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <AdminShell
      title="Admin Dashboard"
      subtitle="Giám sát tồn kho đa quốc gia, kết nối Proxy6.net, doanh thu, lợi nhuận gộp, hàng đợi BullMQ và sức khỏe hệ thống"
    >
      {error && <ErrorState message={error} onRetry={load} />}

      {loading ? (
        <div style={{ display: 'grid', gap: 18 }}>
          <div className="grid grid-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="card kpi-card">
                <Skeleton height={16} width="60%" />
                <Skeleton height={30} width="50%" />
              </div>
            ))}
          </div>
          <Skeleton height={240} />
        </div>
      ) : (
        data && (
          <div style={{ display: 'grid', gap: 22 }}>
            {!data.paymentConfigured && (
              <div className="alert alert-warning">
                <AlertTriangle size={20} color="var(--brand-amber)" style={{ flexShrink: 0 }} />
                <div style={{ flex: 1 }}>
                  <strong>Chưa cấu hình QR ngân hàng thanh toán.</strong> Checkout sản xuất đang được vô hiệu hóa để không dùng QR giả.{' '}
                  <Link href="/admin/settings" style={{ textDecoration: 'underline', fontWeight: 700 }}>
                    Cấu hình ngay tại Admin Settings →
                  </Link>
                </div>
              </div>
            )}

            {data.proxy6Status?.connected && (
              <div className="alert alert-success">
                <CheckCircle2 size={20} color="var(--brand-emerald)" style={{ flexShrink: 0 }} />
                <div style={{ flex: 1 }} className="text-sm">
                  <strong>Proxy6.net API đang trực tuyến ({data.proxy6Status.maskedKey})</strong> — Số dư ví đại lý:{' '}
                  <strong style={{ color: 'var(--brand-emerald)' }}>
                    {data.proxy6Status.balance} {data.proxy6Status.currency}
                  </strong>
                  . Các gói bật Proxy6 sẽ tự động mua &amp; giao 1 chạm khi bạn duyệt tiền.{' '}
                  <Link href="/admin/products" style={{ textDecoration: 'underline', fontWeight: 700 }}>
                    Quản lý gói Proxy6 →
                  </Link>
                </div>
              </div>
            )}

            <div className="grid grid-4">
              <div className="card kpi-card">
                <div className="kpi-label">
                  <span>Tổng khách hàng</span>
                  <Users size={16} color="var(--brand-blue)" />
                </div>
                <div className="kpi-value">{data.kpis.totalCustomers}</div>
              </div>
              <div className="card kpi-card">
                <div className="kpi-label">
                  <span>Tổng doanh thu</span>
                  <TrendingUp size={16} color="var(--brand-blue)" />
                </div>
                <div className="kpi-value">{formatVnd(data.kpis.totalRevenueVnd)}</div>
              </div>
              <div className="card kpi-card">
                <div className="kpi-label">
                  <span>Giá vốn (COGS)</span>
                  <Database size={16} color="var(--text-muted)" />
                </div>
                <div className="kpi-value">{formatVnd(data.kpis.totalCostVnd)}</div>
              </div>
              <div className="card kpi-card">
                <div className="kpi-label">
                  <span>Lợi nhuận gộp</span>
                  <TrendingUp size={16} color="var(--brand-emerald)" />
                </div>
                <div className="kpi-value" style={{ color: 'var(--brand-emerald)' }}>
                  {formatVnd(data.kpis.grossProfitVnd)}
                </div>
              </div>

              <div className="card kpi-card">
                <div className="kpi-label">
                  <span>Tồn kho khả dụng</span>
                  <Database size={16} color="var(--brand-cyan)" />
                </div>
                <div className="kpi-value">{data.kpis.totalAvailableInventory}</div>
              </div>
              <div className="card kpi-card">
                <div className="kpi-label">
                  <span>Đơn chờ xác nhận tiền</span>
                  <Clock size={16} color="var(--brand-amber)" />
                </div>
                <div className="kpi-value">{data.kpis.pendingConfirmationOrders}</div>
                <Link href="/admin/payments" className="text-xs" style={{ color: 'var(--brand-blue)' }}>
                  Mở danh sách duyệt tiền →
                </Link>
              </div>
              <div className="card kpi-card">
                <div className="kpi-label">
                  <span>Đơn chờ giao Proxy</span>
                  <Truck size={16} color="var(--brand-cyan)" />
                </div>
                <div className="kpi-value">{data.kpis.pendingDeliveryOrders}</div>
                <Link href="/admin/delivery" className="text-xs" style={{ color: 'var(--brand-blue)' }}>
                  Mở hàng đợi giao →
                </Link>
              </div>
              <div className="card kpi-card">
                <div className="kpi-label">
                  <span>Hoàn thành / Hết hạn</span>
                  <CheckCircle2 size={16} color="var(--brand-emerald)" />
                </div>
                <div className="kpi-value">
                  {data.kpis.completedOrders}{' '}
                  <span className="text-sm text-muted">/ {data.kpis.expiredProxies} hết hạn</span>
                </div>
              </div>
            </div>

            {/* 5-Country Inventory Breakdown */}
            <div className="card">
              <div className="card-header">
                <h2 className="h3">Tồn kho theo 5 quốc gia (US · CA · JP · SG · MX)</h2>
                <Link href="/admin/import" className="btn btn-primary btn-sm">
                  <Upload size={14} /> Nhập kho TXT
                </Link>
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Quốc gia</th>
                      <th>Sẵn sàng</th>
                      <th>Đang giữ chỗ</th>
                      <th>Đã giao</th>
                      <th>Hết hạn</th>
                      <th>Tạm khóa</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.inventoryByCountry.map((row) => (
                      <tr key={row.country}>
                        <td>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, fontWeight: 700 }}>
                            <CountryFlag code={row.country} size={22} />
                            {row.country}
                          </span>
                        </td>
                        <td>
                          <span className="badge badge-emerald">{row.available}</span>
                        </td>
                        <td>
                          <span className="badge badge-amber">{row.reserved}</span>
                        </td>
                        <td>
                          <span className="badge badge-blue">{row.delivered}</span>
                        </td>
                        <td>{row.expired}</td>
                        <td>{row.disabled}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Queues & Server Health */}
            <div className="grid grid-2">
              <div className="card">
                <div className="card-header">
                  <h2 className="h3">Trạng thái 7 hàng đợi BullMQ</h2>
                  <Link href="/admin/queue" className="btn btn-secondary btn-sm">
                    Quản lý Queue
                  </Link>
                </div>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Queue</th>
                        <th>Wait</th>
                        <th>Active</th>
                        <th>Done</th>
                        <th>Failed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.queues.map((q) => (
                        <tr key={q.name}>
                          <td className="mono text-xs">{q.name}</td>
                          <td>{q.waiting}</td>
                          <td>{q.active}</td>
                          <td>{q.completed}</td>
                          <td>
                            <span className={`badge ${q.failed > 0 ? 'badge-rose' : 'badge-neutral'}`}>
                              {q.failed}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card card-body" style={{ display: 'grid', gap: 14, alignContent: 'start' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h2 className="h3" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Activity size={18} color="var(--brand-emerald)" /> Server Health
                  </h2>
                  <span className={`badge ${data.serverHealth.status === 'ok' ? 'badge-emerald' : 'badge-rose'}`}>
                    {data.serverHealth.status.toUpperCase()}
                  </span>
                </div>
                <div style={{ display: 'grid', gap: 10 }} className="text-sm">
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="text-muted">PostgreSQL</span>
                    <span className="badge badge-emerald">{data.serverHealth.database}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="text-muted">Redis / BullMQ</span>
                    <span className="badge badge-emerald">{data.serverHealth.redis}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="text-muted">Memory RSS / Heap</span>
                    <span className="mono">
                      {data.serverHealth.memoryRssMb} MB / {data.serverHealth.heapUsedMb} MB
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="text-muted">CPU Load Avg (1m)</span>
                    <span className="mono">{data.serverHealth.loadAvg1m}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="text-muted">Runtime & Uptime</span>
                    <span className="mono">
                      {data.serverHealth.nodeVersion} · {data.serverHealth.uptimeSeconds}s
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )
      )}
    </AdminShell>
  );
}
