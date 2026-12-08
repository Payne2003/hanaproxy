'use client';

import React, { useEffect, useState } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { useToast } from '@/components/Providers';
import { EmptyState, ErrorState, Skeleton, StatusBadge } from '@/components/UiPrimitives';
import { apiFetch, formatDateTime } from '@/lib/api';

interface CustomerRow {
  id: string;
  email: string;
  fullName: string;
  status: 'ACTIVE' | 'SUSPENDED';
  lastLoginAt: string | null;
  createdAt: string;
  _count: { orders: number; ownedProxies: number };
}

export default function AdminCustomersPage() {
  const { toast } = useToast();
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<{ customers: CustomerRow[] }>('/api/admin/customers')
      .then((res) => setCustomers(res.customers))
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải danh sách khách hàng'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleToggleStatus = async (c: CustomerRow) => {
    const nextStatus = c.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    try {
      await apiFetch(`/api/admin/customers/${c.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus })
      });
      toast(`Đã cập nhật trạng thái ${c.email} thành ${nextStatus}`, 'success');
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Cập nhật thất bại', 'error');
    }
  };

  return (
    <AdminShell
      title="Quản lý Khách hàng"
      subtitle="Theo dõi danh sách tài khoản đăng nhập Google (không cho phép nâng role từ giao diện)"
    >
      {error && <ErrorState message={error} onRetry={load} />}
      <div className="card">
        {loading ? (
          <div className="card-body">
            <Skeleton height={120} />
          </div>
        ) : customers.length === 0 ? (
          <EmptyState title="Chưa có khách hàng nào" description="Khách hàng đăng nhập Google sẽ xuất hiện tại đây." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Khách hàng</th>
                  <th>Đơn hàng</th>
                  <th>Proxy sở hữu</th>
                  <th>Trạng thái</th>
                  <th>Đăng nhập gần nhất</th>
                  <th>Ngày tạo</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{c.fullName}</div>
                      <div className="text-xs text-muted">{c.email}</div>
                    </td>
                    <td>{c._count.orders}</td>
                    <td>{c._count.ownedProxies}</td>
                    <td>
                      <StatusBadge status={c.status} />
                    </td>
                    <td className="text-xs text-muted">{formatDateTime(c.lastLoginAt)}</td>
                    <td className="text-xs text-muted">{formatDateTime(c.createdAt)}</td>
                    <td>
                      <button
                        type="button"
                        className={`btn btn-sm ${c.status === 'ACTIVE' ? 'btn-danger' : 'btn-emerald'}`}
                        onClick={() => void handleToggleStatus(c)}
                      >
                        {c.status === 'ACTIVE' ? 'Tạm khóa' : 'Mở khóa'}
                      </button>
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
