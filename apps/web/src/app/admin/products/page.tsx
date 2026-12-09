'use client';

import React, { useEffect, useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { CountryFlag } from '@/components/BrandLogo';
import { useToast } from '@/components/Providers';
import { ConfirmDialog, ErrorState, Skeleton, StatusBadge } from '@/components/UiPrimitives';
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
  manualStockCapacity: number;
  description: string;
  isActive: boolean;
}

interface ProductEditState {
  country: string;
  cost: string;
  sale: string;
  manualStock: string;
  active: boolean;
}

export default function AdminProductsPage() {
  const { toast } = useToast();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [priceEdits, setPriceEdits] = useState<Record<string, ProductEditState>>({});

  const [newForm, setNewForm] = useState({
    country: 'US',
    name: '',
    slug: '',
    protocol: 'HTTP',
    proxyType: 'DATACENTER',
    durationDays: 30,
    costPriceVnd: 20000,
    salePriceVnd: 45000,
    manualStockCapacity: 100,
    description: ''
  });

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<{ products: Product[] }>('/api/admin/products')
      .then((res) => {
        setProducts(res.products);
        const edits: Record<string, ProductEditState> = {};
        for (const p of res.products) {
          edits[p.id] = {
            country: p.country,
            cost: String(p.costPriceVnd),
            sale: String(p.salePriceVnd),
            manualStock: String(p.manualStockCapacity ?? 0),
            active: p.isActive
          };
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

    const costPriceVnd = Number.parseInt(edit.cost.trim() || '0', 10);
    const salePriceVnd = Number.parseInt(edit.sale.trim() || '0', 10);
    const manualStockCapacity = Number.parseInt(edit.manualStock.trim() || '0', 10);

    if (Number.isNaN(costPriceVnd) || costPriceVnd < 0) {
      toast('Giá vốn phải là số nguyên >= 0', 'error');
      return;
    }
    if (Number.isNaN(salePriceVnd) || salePriceVnd < 1000) {
      toast('Giá bán phải từ 1.000đ trở lên', 'error');
      return;
    }
    if (Number.isNaN(manualStockCapacity) || manualStockCapacity < 0 || manualStockCapacity > 100000) {
      toast('Slot giao thủ công phải từ 0 đến 100.000', 'error');
      return;
    }

    setSavingId(id);
    try {
      await apiFetch(`/api/admin/products/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          country: edit.country,
          costPriceVnd,
          salePriceVnd,
          manualStockCapacity,
          isActive: edit.active
        })
      });
      toast('Đã cập nhật quốc gia, giá bán, slot giao thủ công và trạng thái', 'success');
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Cập nhật thất bại', 'error');
    } finally {
      setSavingId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/admin/products/${deleteTarget.id}`, {
        method: 'DELETE'
      });
      toast(`Đã xóa gói "${deleteTarget.name}"`, 'success');
      setDeleteTarget(null);
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Xóa gói sản phẩm thất bại', 'error');
    } finally {
      setDeleting(false);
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
      title="Quản lý Sản phẩm, Giá bán & Slot hiển thị"
      subtitle="Điều chỉnh giá vốn, giá bán, quốc gia và số lượng slot giao thủ công hiển thị trên trang chủ theo 5 quốc gia"
    >
      {error && <ErrorState message={error} onRetry={load} />}

      <div className="alert alert-info" style={{ marginBottom: 18 }}>
        <div className="text-sm">
          <strong>Cơ chế Kho Kết Hợp (Hybrid):</strong> Số lượng hiển thị cho khách ={' '}
          <strong>Proxy thật đã nạp TXT</strong> + <strong>Slot giao thủ công</strong> (mặc định 100/gói).
          Khi khách đặt mua từ Slot giao thủ công và chuyển khoản xong, bạn chỉ cần dán danh sách Proxy thật
          tại mục <strong>Xác nhận giao Proxy</strong> để cấp trực tiếp cho khách.
        </div>
      </div>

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
                    <th>Slot giao thủ công</th>
                    <th>Giá vốn (VND)</th>
                    <th>Giá bán (VND)</th>
                    <th>Biên lãi</th>
                    <th>Trạng thái</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((p) => {
                    const edit = priceEdits[p.id] || {
                      country: p.country,
                      cost: String(p.costPriceVnd),
                      sale: String(p.salePriceVnd),
                      manualStock: String(p.manualStockCapacity ?? 0),
                      active: p.isActive
                    };
                    const profit =
                      (Number.parseInt(edit.sale || '0', 10) || 0) -
                      (Number.parseInt(edit.cost || '0', 10) || 0);
                    return (
                      <tr key={p.id}>
                        <td>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                            <CountryFlag code={edit.country} size={20} />
                            <select
                              className="select"
                              style={{ width: 72, padding: '6px 8px' }}
                              value={edit.country}
                              onChange={(e) =>
                                setPriceEdits((prev) => ({
                                  ...prev,
                                  [p.id]: { ...edit, country: e.target.value }
                                }))
                              }
                            >
                              {['US', 'CA', 'JP', 'SG', 'MX'].map((c) => (
                                <option key={c} value={c}>{c}</option>
                              ))}
                            </select>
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
                            type="text"
                            inputMode="numeric"
                            className="input"
                            style={{ width: 92 }}
                            value={edit.manualStock}
                            onChange={(e) => {
                              const cleaned = e.target.value.replace(/[^0-9]/g, '');
                              setPriceEdits((prev) => ({
                                ...prev,
                                [p.id]: { ...edit, manualStock: cleaned }
                              }));
                            }}
                          />
                        </td>
                        <td>
                          <input
                            type="text"
                            inputMode="numeric"
                            className="input"
                            style={{ width: 110 }}
                            value={edit.cost}
                            onChange={(e) => {
                              const cleaned = e.target.value.replace(/[^0-9]/g, '');
                              setPriceEdits((prev) => ({
                                ...prev,
                                [p.id]: { ...edit, cost: cleaned }
                              }));
                            }}
                          />
                        </td>
                        <td>
                          <input
                            type="text"
                            inputMode="numeric"
                            className="input"
                            style={{ width: 110 }}
                            value={edit.sale}
                            onChange={(e) => {
                              const cleaned = e.target.value.replace(/[^0-9]/g, '');
                              setPriceEdits((prev) => ({
                                ...prev,
                                [p.id]: { ...edit, sale: cleaned }
                              }));
                            }}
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
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={savingId === p.id}
                              onClick={() => void handleSave(p.id)}
                            >
                              <Save size={14} /> {savingId === p.id ? 'Đang lưu...' : 'Lưu'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              title="Xóa gói sản phẩm"
                              onClick={() => setDeleteTarget(p)}
                            >
                              <Trash2 size={14} /> Xóa
                            </button>
                          </div>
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
              <label className="label">Slot giao thủ công (hiển thị)</label>
              <input
                type="number"
                min={0}
                max={100000}
                className="input"
                value={newForm.manualStockCapacity}
                onChange={(e) =>
                  setNewForm({ ...newForm, manualStockCapacity: Number(e.target.value) })
                }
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
            <div className="field" style={{ gridColumn: '1 / -1' }}>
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

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Xóa gói sản phẩm?"
        description={`Bạn có chắc muốn xóa vĩnh viễn gói "${deleteTarget?.name ?? ''}" (${deleteTarget?.slug ?? ''})? Gói đang có đơn hàng chưa hoàn tất sẽ không thể xóa.`}
        confirmLabel="Xóa gói sản phẩm"
        variant="danger"
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </AdminShell>
  );
}
