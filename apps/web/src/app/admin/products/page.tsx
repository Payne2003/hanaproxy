'use client';

import React, { useEffect, useState } from 'react';
import { Plus, Save } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { CountryFlag } from '@/components/BrandLogo';
import { useToast } from '@/components/Providers';
import { ErrorState, Skeleton, StatusBadge } from '@/components/UiPrimitives';
import { apiFetch, formatVnd } from '@/lib/api';

interface Product {
  id: string;
  country: string;
  name: string;
  slug: string;
  protocol: string;
  proxyType: string;
  durationDays: number;
  costPriceVnd: number;
  salePriceVnd: number;
  description: string;
  isActive: boolean;
}

export default function AdminProductsPage() {
  const { toast } = useToast();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [priceEdits, setPriceEdits] = useState<Record<string, { cost: number; sale: number; active: boolean }>>({});

  const [newForm, setNewForm] = useState({
    country: 'US',
    name: '',
    slug: '',
    protocol: 'HTTP',
    proxyType: 'DATACENTER',
    durationDays: 30,
    costPriceVnd: 20000,
    salePriceVnd: 45000,
    description: ''
  });

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<{ products: Product[] }>('/api/admin/products')
      .then((res) => {
        setProducts(res.products);
        const edits: Record<string, { cost: number; sale: number; active: boolean }> = {};
        for (const p of res.products) {
          edits[p.id] = { cost: p.costPriceVnd, sale: p.salePriceVnd, active: p.isActive };
        }
        setPriceEdits(edits);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải sản phẩm'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleSave = async (id: string) => {
    const edit = priceEdits[id];
    if (!edit) return;
    try {
      await apiFetch(`/api/admin/products/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          costPriceVnd: edit.cost,
          salePriceVnd: edit.sale,
          isActive: edit.active
        })
      });
      toast('Đã cập nhật giá bán và trạng thái gói sản phẩm', 'success');
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Cập nhật thất bại', 'error');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/products', {
        method: 'POST',
        body: JSON.stringify(newForm)
      });
      toast('Đã tạo gói sản phẩm mới', 'success');
      setNewForm({ ...newForm, name: '', slug: '', description: '' });
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Tạo sản phẩm thất bại', 'error');
    }
  };

  return (
    <AdminShell
      title="Quản lý Sản phẩm & Giá bán"
      subtitle="Điều chỉnh giá vốn, giá bán và mở/tắt gói sản phẩm theo 5 quốc gia mà không cần sửa source code"
    >
      {error && <ErrorState message={error} onRetry={load} />}

      <div style={{ display: 'grid', gap: 22 }}>
        <div className="card">
          <div className="card-header">
            <h2 className="h3">Danh sách gói sản phẩm ({products.length})</h2>
          </div>
          {loading ? (
            <div className="card-body">
              <Skeleton height={120} />
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Quốc gia</th>
                    <th>Tên gói</th>
                    <th>Giao thức / Loại</th>
                    <th>Giá vốn (VND)</th>
                    <th>Giá bán (VND)</th>
                    <th>Biên lãi</th>
                    <th>Trạng thái</th>
                    <th>Lưu</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((p) => {
                    const edit = priceEdits[p.id] || { cost: p.costPriceVnd, sale: p.salePriceVnd, active: p.isActive };
                    const profit = edit.sale - edit.cost;
                    return (
                      <tr key={p.id}>
                        <td>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                            <CountryFlag code={p.country} size={20} />
                            <strong>{p.country}</strong>
                          </span>
                        </td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{p.name}</div>
                          <div className="mono text-xs text-muted">{p.slug}</div>
                        </td>
                        <td>
                          <span className="badge badge-blue">
                            {p.protocol} · {p.proxyType}
                          </span>
                        </td>
                        <td>
                          <input
                            type="number"
                            className="input"
                            style={{ width: 120 }}
                            value={edit.cost}
                            onChange={(e) =>
                              setPriceEdits((prev) => ({
                                ...prev,
                                [p.id]: { ...edit, cost: Number(e.target.value) }
                              }))
                            }
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            className="input"
                            style={{ width: 120 }}
                            value={edit.sale}
                            onChange={(e) =>
                              setPriceEdits((prev) => ({
                                ...prev,
                                [p.id]: { ...edit, sale: Number(e.target.value) }
                              }))
                            }
                          />
                        </td>
                        <td style={{ fontWeight: 700, color: profit >= 0 ? 'var(--brand-emerald)' : 'var(--brand-rose)' }}>
                          {formatVnd(profit)}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() =>
                              setPriceEdits((prev) => ({
                                ...prev,
                                [p.id]: { ...edit, active: !edit.active }
                              }))
                            }
                          >
                            <StatusBadge status={edit.active ? 'ACTIVE' : 'DISABLED'} />
                          </button>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => void handleSave(p.id)}
                          >
                            <Save size={14} /> Lưu
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card card-body">
          <h2 className="h3" style={{ marginBottom: 14 }}>
            Thêm gói sản phẩm mới
          </h2>
          <form onSubmit={handleCreate} className="grid grid-3">
            <div className="field">
              <label className="label">Quốc gia</label>
              <select
                className="select"
                value={newForm.country}
                onChange={(e) => setNewForm({ ...newForm, country: e.target.value })}
              >
                {['US', 'CA', 'JP', 'SG', 'MX'].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="label">Tên gói</label>
              <input
                className="input"
                value={newForm.name}
                onChange={(e) => setNewForm({ ...newForm, name: e.target.value })}
                required
              />
            </div>
            <div className="field">
              <label className="label">Slug (chữ thường, dấu gạch nối)</label>
              <input
                className="input mono"
                placeholder="jp-socks5-isp-30d"
                value={newForm.slug}
                onChange={(e) => setNewForm({ ...newForm, slug: e.target.value })}
                required
              />
            </div>
            <div className="field">
              <label className="label">Protocol</label>
              <select
                className="select"
                value={newForm.protocol}
                onChange={(e) => setNewForm({ ...newForm, protocol: e.target.value })}
              >
                <option value="HTTP">HTTP</option>
                <option value="HTTPS">HTTPS</option>
                <option value="SOCKS5">SOCKS5</option>
              </select>
            </div>
            <div className="field">
              <label className="label">Loại proxy</label>
              <select
                className="select"
                value={newForm.proxyType}
                onChange={(e) => setNewForm({ ...newForm, proxyType: e.target.value })}
              >
                <option value="DATACENTER">DATACENTER</option>
                <option value="ISP">ISP</option>
                <option value="RESIDENTIAL">RESIDENTIAL</option>
                <option value="MOBILE">MOBILE</option>
              </select>
            </div>
            <div className="field">
              <label className="label">Số ngày sử dụng</label>
              <input
                type="number"
                className="input"
                value={newForm.durationDays}
                onChange={(e) => setNewForm({ ...newForm, durationDays: Number(e.target.value) })}
                required
              />
            </div>
            <div className="field">
              <label className="label">Giá vốn (VND)</label>
              <input
                type="number"
                className="input"
                value={newForm.costPriceVnd}
                onChange={(e) => setNewForm({ ...newForm, costPriceVnd: Number(e.target.value) })}
                required
              />
            </div>
            <div className="field">
              <label className="label">Giá bán (VND)</label>
              <input
                type="number"
                className="input"
                value={newForm.salePriceVnd}
                onChange={(e) => setNewForm({ ...newForm, salePriceVnd: Number(e.target.value) })}
                required
              />
            </div>
            <div className="field">
              <label className="label">Mô tả</label>
              <input
                className="input"
                value={newForm.description}
                onChange={(e) => setNewForm({ ...newForm, description: e.target.value })}
                required
              />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <button type="submit" className="btn btn-primary">
                <Plus size={16} /> Tạo gói sản phẩm
              </button>
            </div>
          </form>
        </div>
      </div>
    </AdminShell>
  );
}
