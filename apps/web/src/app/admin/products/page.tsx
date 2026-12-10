'use client';

import React, { useEffect, useState } from 'react';
import { Plus, Save, Trash2, Plug, RefreshCw } from 'lucide-react';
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
  proxy6Enabled: boolean;
  proxy6Version: number;
  description: string;
  isActive: boolean;
}

interface ProductEditState {
  country: string;
  cost: string;
  sale: string;
  manualStock: string;
  proxy6Enabled: boolean;
  proxy6Version: number;
  active: boolean;
}

interface Proxy6CountryOption {
  code: string;
  nameVi: string;
  nameEn: string;
}

const DEFAULT_CORE_COUNTRIES: Proxy6CountryOption[] = [
  { code: 'US', nameVi: 'Hoa Kỳ', nameEn: 'United States' },
  { code: 'CA', nameVi: 'Canada', nameEn: 'Canada' },
  { code: 'JP', nameVi: 'Nhật Bản', nameEn: 'Japan' },
  { code: 'SG', nameVi: 'Singapore', nameEn: 'Singapore' },
  { code: 'MX', nameVi: 'Mexico', nameEn: 'Mexico' }
];

const PROXY6_VERSION_NAME: Record<number, string> = {
  4: 'IPv4 Riêng (v4)',
  3: 'IPv4 Shared (v3)',
  6: 'IPv6 Riêng (v6)'
};

export default function AdminProductsPage() {
  const { toast } = useToast();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [priceEdits, setPriceEdits] = useState<Record<string, ProductEditState>>({});

  // Proxy6 live country discovery & quote preview
  const [proxy6Countries, setProxy6Countries] = useState<Proxy6CountryOption[]>(DEFAULT_CORE_COUNTRIES);
  const [loadingP6Countries, setLoadingP6Countries] = useState(false);
  const [quoteInfo, setQuoteInfo] = useState<{ count: number; priceSingle: number | null; currency: string | null } | null>(null);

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
    proxy6Enabled: false,
    proxy6Version: 4,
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
            proxy6Enabled: Boolean(p.proxy6Enabled),
            proxy6Version: [3, 4, 6].includes(p.proxy6Version) ? p.proxy6Version : 4,
            active: p.isActive
          };
        }
        setPriceEdits(edits);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải sản phẩm'))
      .finally(() => setLoading(false));
  };

  const loadProxy6Countries = (version: number) => {
    setLoadingP6Countries(true);
    apiFetch<{ version: number; countries: Proxy6CountryOption[] }>(
      `/api/admin/proxy6/countries?version=${version}`
    )
      .then((res) => {
        if (res.countries.length > 0) {
          const merged = new Map<string, Proxy6CountryOption>();
          for (const c of DEFAULT_CORE_COUNTRIES) merged.set(c.code, c);
          for (const c of res.countries) merged.set(c.code, c);
          setProxy6Countries(Array.from(merged.values()).sort((a, b) => a.code.localeCompare(b.code)));
        }
      })
      .catch(() => {
        // Keep core fallback if Proxy6 key not configured yet
      })
      .finally(() => setLoadingP6Countries(false));
  };

  useEffect(() => {
    load();
    loadProxy6Countries(4);
  }, []);

  useEffect(() => {
    if (!newForm.proxy6Enabled || !/^[A-Z]{2}$/.test(newForm.country.trim().toUpperCase())) {
      setQuoteInfo(null);
      return;
    }
    let active = true;
    apiFetch<{ count: number; priceSingle: number | null; currency: string | null }>(
      `/api/admin/proxy6/quote?country=${newForm.country.trim().toUpperCase()}&version=${newForm.proxy6Version}&periodDays=${newForm.durationDays}`
    )
      .then((q) => {
        if (active) setQuoteInfo(q);
      })
      .catch(() => {
        if (active) setQuoteInfo(null);
      });
    return () => {
      active = false;
    };
  }, [newForm.proxy6Enabled, newForm.country, newForm.proxy6Version, newForm.durationDays]);

  const handleSave = async (id: string) => {
    const edit = priceEdits[id];
    if (!edit) return;

    const countryCode = edit.country.trim().toUpperCase();
    const costPriceVnd = Number.parseInt(edit.cost.trim() || '0', 10);
    const salePriceVnd = Number.parseInt(edit.sale.trim() || '0', 10);
    const manualStockCapacity = Number.parseInt(edit.manualStock.trim() || '0', 10);

    if (!/^[A-Z]{2}$/.test(countryCode)) {
      toast('Mã quốc gia phải là 2 chữ cái chuẩn ISO2 (ví dụ: US, JP, DE, GB)', 'error');
      return;
    }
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
          country: countryCode,
          costPriceVnd,
          salePriceVnd,
          manualStockCapacity,
          proxy6Enabled: edit.proxy6Enabled,
          proxy6Version: edit.proxy6Version,
          isActive: edit.active
        })
      });
      toast('Đã cập nhật cấu hình gói sản phẩm thành công', 'success');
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

  const autoFillProxy6NameAndSlug = (countryCode: string, ver: number, protocol: string, days: number) => {
    const upper = countryCode.trim().toUpperCase();
    const found = proxy6Countries.find((c) => c.code === upper);
    const labelCountry = found ? `${found.nameVi} (${upper})` : upper;
    const verText = ver === 4 ? 'IPv4 Riêng' : ver === 3 ? 'IPv4 Shared' : 'IPv6 Riêng';
    const verSlug = ver === 4 ? 'ipv4' : ver === 3 ? 'ipv4-shared' : 'ipv6';
    setNewForm((prev) => ({
      ...prev,
      country: upper,
      proxy6Version: ver,
      name: `Proxy ${labelCountry} — ${verText} (${protocol})`,
      slug: `${upper.toLowerCase()}-${verSlug}-${protocol.toLowerCase()}-${days}d`,
      description:
        prev.description ||
        `Proxy ${verText} ${labelCountry} chính hãng tốc độ cao, tự động cấp phát ngay khi xác nhận thanh toán.`
    }));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/products', {
        method: 'POST',
        body: JSON.stringify({
          ...newForm,
          country: newForm.country.trim().toUpperCase()
        })
      });
      toast('Đã tạo gói sản phẩm mới', 'success');
      setNewForm({ ...newForm, name: '', slug: '', description: '' });
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Tạo sản phẩm thất bại', 'error');
    }
  };

  const allKnownCountries = Array.from(
    new Set([
      ...proxy6Countries.map((c) => c.code),
      ...products.map((p) => p.country)
    ])
  ).sort();

  return (
    <AdminShell
      title="Quản lý Sản phẩm, Giá bán & Nguồn Proxy6.net"
      subtitle="Bật bán tự động từ Proxy6.net (IPv4 Riêng v4, IPv4 Shared v3, IPv6 v6 cho mọi quốc gia) hoặc bán từ Kho TXT / Slot giao thủ công"
    >
      {error && <ErrorState message={error} onRetry={load} />}

      <div className="alert alert-info" style={{ marginBottom: 18 }}>
        <div className="text-sm">
          <strong>3 chế độ nguồn hàng linh hoạt trên từng gói:</strong>{' '}
          (1) <strong>Bật Proxy6 API</strong>: tự đồng bộ tồn kho thật từ Proxy6.net &amp; tự động mua + giao ngay 1 chạm khi bạn bấm <em>Xác nhận thanh toán</em>;{' '}
          (2) <strong>Kho TXT</strong>: ưu tiên rút từ file TXT đã nạp nếu có sẵn;{' '}
          (3) <strong>Slot thủ công</strong>: hiển thị số slot tùy chỉnh để Super Admin dán proxy thật khi giao.
        </div>
      </div>

      <div style={{ display: 'grid', gap: 22 }}>
        <div className="card">
          <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <h2 className="h3">Danh sách gói sản phẩm ({products.length})</h2>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loadingP6Countries}
              onClick={() => loadProxy6Countries(newForm.proxy6Version)}
            >
              <RefreshCw size={14} /> {loadingP6Countries ? 'Đang tải...' : 'Đồng bộ danh sách quốc gia từ Proxy6'}
            </button>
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
                    <th>Giao thức</th>
                    <th>Nguồn cấp / Phiên bản Proxy6</th>
                    <th>Slot thủ công</th>
                    <th>Giá vốn</th>
                    <th>Giá bán</th>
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
                      proxy6Enabled: Boolean(p.proxy6Enabled),
                      proxy6Version: p.proxy6Version || 4,
                      active: p.isActive
                    };
                    const profit =
                      (Number.parseInt(edit.sale || '0', 10) || 0) -
                      (Number.parseInt(edit.cost || '0', 10) || 0);
                    return (
                      <tr key={p.id}>
                        <td>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <CountryFlag code={edit.country} size={20} />
                            <input
                              type="text"
                              maxLength={2}
                              list="iso2-country-list"
                              className="input mono"
                              style={{ width: 58, padding: '6px 8px', textTransform: 'uppercase' }}
                              value={edit.country}
                              onChange={(e) =>
                                setPriceEdits((prev) => ({
                                  ...prev,
                                  [p.id]: { ...edit, country: e.target.value.toUpperCase() }
                                }))
                              }
                            />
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
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 165 }}>
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                              <input
                                type="checkbox"
                                checked={edit.proxy6Enabled}
                                onChange={(e) =>
                                  setPriceEdits((prev) => ({
                                    ...prev,
                                    [p.id]: { ...edit, proxy6Enabled: e.target.checked }
                                  }))
                                }
                              />
                              <span style={{ color: edit.proxy6Enabled ? 'var(--brand-cyan)' : 'var(--text-muted)' }}>
                                {edit.proxy6Enabled ? 'Proxy6 Tự động' : 'Kho TXT / Thủ công'}
                              </span>
                            </label>
                            {edit.proxy6Enabled && (
                              <select
                                className="select"
                                style={{ padding: '4px 8px', fontSize: 12 }}
                                value={edit.proxy6Version}
                                onChange={(e) =>
                                  setPriceEdits((prev) => ({
                                    ...prev,
                                    [p.id]: { ...edit, proxy6Version: Number(e.target.value) }
                                  }))
                                }
                              >
                                <option value={4}>v4 — IPv4 Riêng</option>
                                <option value={3}>v3 — IPv4 Shared</option>
                                <option value={6}>v6 — IPv6 Riêng</option>
                              </select>
                            )}
                          </div>
                        </td>
                        <td>
                          <input
                            type="text"
                            inputMode="numeric"
                            className="input"
                            style={{ width: 82, opacity: edit.proxy6Enabled ? 0.5 : 1 }}
                            disabled={edit.proxy6Enabled}
                            title={edit.proxy6Enabled ? 'Đang dùng tồn kho thực trực tiếp từ Proxy6.net' : 'Số slot hiển thị khi giao thủ công'}
                            value={edit.proxy6Enabled ? 'Live P6' : edit.manualStock}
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
                            style={{ width: 104 }}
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
                            style={{ width: 104 }}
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
                              <Save size={14} /> {savingId === p.id ? '...' : 'Lưu'}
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

        <datalist id="iso2-country-list">
          {allKnownCountries.map((c) => {
            const meta = proxy6Countries.find((x) => x.code === c);
            return (
              <option key={c} value={c}>
                {meta ? `${c} — ${meta.nameVi}` : c}
              </option>
            );
          })}
        </datalist>

        <div className="card card-body">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
            <h2 className="h3" style={{ margin: 0 }}>
              Thêm gói sản phẩm mới (Hỗ trợ mọi quốc gia Proxy6 &amp; Kho riêng)
            </h2>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '6px 12px',
                borderRadius: 8,
                background: newForm.proxy6Enabled ? 'rgba(6, 182, 212, 0.14)' : 'var(--bg-subtle)',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: 13
              }}
            >
              <input
                type="checkbox"
                checked={newForm.proxy6Enabled}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  setNewForm((prev) => ({ ...prev, proxy6Enabled: enabled }));
                  if (enabled) {
                    loadProxy6Countries(newForm.proxy6Version);
                    autoFillProxy6NameAndSlug(
                      newForm.country,
                      newForm.proxy6Version,
                      newForm.protocol,
                      newForm.durationDays
                    );
                  }
                }}
              />
              <Plug size={15} color="var(--brand-cyan)" />
              <span>Bật tự động mua &amp; giao qua Proxy6.net API</span>
            </label>
          </div>

          {newForm.proxy6Enabled && quoteInfo && (
            <div className="alert alert-success" style={{ marginBottom: 14 }}>
              <div className="text-sm">
                <strong>Tồn kho trực tiếp trên Proxy6.net ({newForm.country} · {PROXY6_VERSION_NAME[newForm.proxy6Version]}):</strong>{' '}
                hiện có <strong>{quoteInfo.count.toLocaleString('vi-VN')} proxy</strong> sẵn sàng mua
                {quoteInfo.priceSingle !== null && (
                  <>
                    {' '}— Giá gốc Proxy6: <strong>{quoteInfo.priceSingle} {quoteInfo.currency}</strong> / proxy / {newForm.durationDays} ngày
                  </>
                )}
                .
              </div>
            </div>
          )}

          <form onSubmit={handleCreate} className="grid grid-3">
            {newForm.proxy6Enabled && (
              <div className="field">
                <label className="label">Dòng Proxy6 (Version)</label>
                <select
                  className="select"
                  value={newForm.proxy6Version}
                  onChange={(e) => {
                    const ver = Number(e.target.value);
                    loadProxy6Countries(ver);
                    autoFillProxy6NameAndSlug(
                      newForm.country,
                      ver,
                      newForm.protocol,
                      newForm.durationDays
                    );
                  }}
                >
                  <option value={4}>4 — IPv4 Riêng (Dedicated)</option>
                  <option value={3}>3 — IPv4 Dùng chung (Shared)</option>
                  <option value={6}>6 — IPv6 Riêng (/64)</option>
                </select>
              </div>
            )}

            <div className="field">
              <label className="label">Quốc gia (chọn từ Proxy6 hoặc nhập mã ISO2)</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <select
                  className="select"
                  value={proxy6Countries.some((c) => c.code === newForm.country) ? newForm.country : ''}
                  onChange={(e) => {
                    const c = e.target.value;
                    if (!c) return;
                    if (newForm.proxy6Enabled) {
                      autoFillProxy6NameAndSlug(c, newForm.proxy6Version, newForm.protocol, newForm.durationDays);
                    } else {
                      setNewForm({ ...newForm, country: c });
                    }
                  }}
                >
                  <option value="">-- Chọn nhanh ({proxy6Countries.length} nước) --</option>
                  {proxy6Countries.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} — {c.nameVi}
                    </option>
                  ))}
                </select>
                <input
                  className="input mono"
                  style={{ width: 74, textTransform: 'uppercase' }}
                  maxLength={2}
                  placeholder="ISO2"
                  value={newForm.country}
                  onChange={(e) => setNewForm({ ...newForm, country: e.target.value.toUpperCase() })}
                  required
                />
              </div>
            </div>

            <div className="field">
              <label className="label">Tên gói hiển thị</label>
              <input
                className="input"
                value={newForm.name}
                onChange={(e) => setNewForm({ ...newForm, name: e.target.value })}
                required
              />
            </div>

            <div className="field">
              <label className="label">Slug duy nhất (chữ thường, dấu gạch nối)</label>
              <input
                className="input mono"
                placeholder="de-ipv4-http-30d"
                value={newForm.slug}
                onChange={(e) => setNewForm({ ...newForm, slug: e.target.value })}
                required
              />
            </div>

            <div className="field">
              <label className="label">Protocol giao cho khách</label>
              <select
                className="select"
                value={newForm.protocol}
                onChange={(e) => {
                  const proto = e.target.value;
                  if (newForm.proxy6Enabled) {
                    autoFillProxy6NameAndSlug(newForm.country, newForm.proxy6Version, proto, newForm.durationDays);
                  } else {
                    setNewForm({ ...newForm, protocol: proto });
                  }
                }}
              >
                <option value="HTTP">HTTP (Proxy6 type=http)</option>
                <option value="HTTPS">HTTPS (Proxy6 type=http)</option>
                <option value="SOCKS5">SOCKS5 (Proxy6 type=socks)</option>
              </select>
            </div>

            <div className="field">
              <label className="label">Phân loại hiển thị</label>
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
              <label className="label">Số ngày thuê (Proxy6 hỗ trợ 3, 7, 14, 30, 60, 90)</label>
              <input
                type="number"
                className="input"
                value={newForm.durationDays}
                onChange={(e) => setNewForm({ ...newForm, durationDays: Number(e.target.value) })}
                required
              />
            </div>

            {!newForm.proxy6Enabled && (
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
            )}

            <div className="field">
              <label className="label">Giá vốn ước tính (VND)</label>
              <input
                type="number"
                className="input"
                value={newForm.costPriceVnd}
                onChange={(e) => setNewForm({ ...newForm, costPriceVnd: Number(e.target.value) })}
                required
              />
            </div>

            <div className="field">
              <label className="label">Giá bán cho khách (VND)</label>
              <input
                type="number"
                className="input"
                value={newForm.salePriceVnd}
                onChange={(e) => setNewForm({ ...newForm, salePriceVnd: Number(e.target.value) })}
                required
              />
            </div>

            <div className="field" style={{ gridColumn: '1 / -1' }}>
              <label className="label">Mô tả gói</label>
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
