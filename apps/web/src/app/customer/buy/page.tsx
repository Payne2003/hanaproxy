'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, ShoppingCart, ShieldCheck } from 'lucide-react';
import { CountryFlag } from '@/components/BrandLogo';
import { CustomerShell } from '@/components/CustomerShell';
import { useToast } from '@/components/Providers';
import { ErrorState, Skeleton } from '@/components/UiPrimitives';
import { apiFetch, formatVnd } from '@/lib/api';

interface ProductItem {
  id: string;
  country: string;
  name: string;
  protocol: string;
  proxyType: string;
  durationDays: number;
  salePriceVnd: number;
  description: string;
  availableStock: number;
}

interface CatalogRes {
  countries?: Array<{ code: string; nameVi: string }>;
  products: ProductItem[];
  checkoutEnabled: boolean;
}

function BuyInner() {
  const router = useRouter();
  const params = useSearchParams();
  const { toast } = useToast();

  const [catalog, setCatalog] = useState<CatalogRes | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [country, setCountry] = useState<string>(params.get('country')?.toUpperCase() || 'US');
  const [selectedProductId, setSelectedProductId] = useState<string>(params.get('productId') || '');
  const [quantity, setQuantity] = useState<number>(1);
  const [submitting, setSubmitting] = useState(false);

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<CatalogRes>('/api/public/catalog')
      .then((res) => {
        setCatalog(res);
        const preferred =
          res.products.find((p) => p.id === params.get('productId')) ||
          res.products.find((p) => p.country === country) ||
          res.products[0];
        if (preferred) {
          setCountry(preferred.country);
          setSelectedProductId(preferred.id);
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải danh sách sản phẩm'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const availableCountries = Array.from(
    new Set(
      (catalog?.products ?? []).length > 0
        ? (catalog?.products ?? []).map((p) => p.country)
        : ['US', 'CA', 'JP', 'SG', 'MX']
    )
  );
  const countryProducts = (catalog?.products ?? []).filter((p) => p.country === country);
  const activeProduct =
    countryProducts.find((p) => p.id === selectedProductId) || countryProducts[0] || null;

  const handleSelectCountry = (c: string) => {
    setCountry(c);
    const first = (catalog?.products ?? []).find((p) => p.country === c);
    setSelectedProductId(first?.id || '');
    setQuantity(1);
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProduct) return;
    setSubmitting(true);
    try {
      const idempotencyKey = `ord-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const order = await apiFetch<{ id: string; orderCode: string }>('/api/customer/orders', {
        method: 'POST',
        idempotencyKey,
        body: JSON.stringify({
          productId: activeProduct.id,
          country: activeProduct.country,
          protocol: activeProduct.protocol,
          proxyType: activeProduct.proxyType,
          quantity
        })
      });
      toast(`Đã tạo đơn ${order.orderCode} và giữ chỗ ${quantity} proxy`, 'success');
      router.push(`/customer/orders?order=${order.id}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Không thể tạo đơn hàng', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const totalAmount = activeProduct ? activeProduct.salePriceVnd * quantity : 0;
  const maxQty = activeProduct ? Math.max(1, Math.min(500, activeProduct.availableStock)) : 1;

  return (
    <CustomerShell title="Mua Proxy" subtitle="Chọn quốc gia, gói proxy và số lượng từ kho khả dụng">
      {error && <ErrorState message={error} onRetry={load} />}

      {catalog && !catalog.checkoutEnabled && (
        <div className="alert alert-warning" style={{ marginBottom: 20 }}>
          <AlertTriangle size={20} color="var(--brand-amber)" style={{ flexShrink: 0 }} />
          <div>
            <strong>Chưa cấu hình mã QR thanh toán thật.</strong> Chức năng đặt hàng đang tạm khóa cho đến khi Super Admin cập nhật ảnh QR và thông tin ngân hàng tại Admin Settings.
          </div>
        </div>
      )}

      {loading ? (
        <Skeleton height={320} />
      ) : (
        <form onSubmit={handleCreateOrder} className="grid grid-3" style={{ alignItems: 'start' }}>
          <div style={{ gridColumn: 'span 2', display: 'grid', gap: 18 }}>
            <div className="card card-body">
              <div className="label" style={{ marginBottom: 12 }}>
                1. Chọn quốc gia
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                {availableCountries.map((c) => {
                  const stock = (catalog?.products ?? [])
                    .filter((p) => p.country === c)
                    .reduce((s, p) => s + p.availableStock, 0);
                  const metaName = catalog?.countries?.find((x) => x.code === c)?.nameVi;
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => handleSelectCountry(c)}
                      className={`btn ${country === c ? 'btn-primary' : 'btn-secondary'}`}
                    >
                      <CountryFlag code={c} size={20} />
                      <span>{metaName ? `${c} · ${metaName}` : c}</span>
                      <span className="text-xs" style={{ opacity: 0.85 }}>
                        ({stock})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="card card-body">
              <div className="label" style={{ marginBottom: 12 }}>
                2. Chọn gói Proxy tại {country}
              </div>
              <div style={{ display: 'grid', gap: 12 }}>
                {countryProducts.map((p) => {
                  const selected = activeProduct?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setSelectedProductId(p.id);
                        setQuantity(1);
                      }}
                      style={{
                        textAlign: 'left',
                        padding: 16,
                        borderRadius: 10,
                        border: `2px solid ${selected ? 'var(--brand-blue)' : 'var(--border-subtle)'}`,
                        background: selected ? 'var(--brand-blue-soft)' : 'var(--bg-surface)',
                        color: 'var(--text-primary)',
                        cursor: 'pointer',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 14,
                        fontFamily: 'inherit'
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700 }}>{p.name}</div>
                        <div className="text-xs text-muted">
                          {p.protocol} · {p.proxyType} · {p.durationDays} ngày
                        </div>
                        <div className="text-xs text-muted" style={{ marginTop: 4 }}>
                          {p.description}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <div style={{ fontWeight: 800, color: 'var(--brand-blue)' }}>
                          {formatVnd(p.salePriceVnd)}
                        </div>
                        <span
                          className={`badge ${p.availableStock > 0 ? 'badge-emerald' : 'badge-neutral'}`}
                          style={{ marginTop: 4 }}
                        >
                          Còn {p.availableStock}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="card card-body">
              <div className="field">
                <label className="label" htmlFor="buy-qty">
                  3. Số lượng proxy muốn đặt mua
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <input
                    id="buy-qty"
                    type="number"
                    className="input"
                    style={{ maxWidth: 160 }}
                    min={1}
                    max={maxQty}
                    value={quantity}
                    onChange={(e) =>
                      setQuantity(Math.max(1, Math.min(maxQty, Number.parseInt(e.target.value || '1', 10))))
                    }
                    required
                  />
                  <span className="text-sm text-muted">
                    Khả dụng tối đa: <strong>{activeProduct?.availableStock ?? 0}</strong> proxy
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="card card-body" style={{ display: 'grid', gap: 16 }}>
            <h2 className="h3">Tóm tắt đơn hàng</h2>
            {activeProduct ? (
              <>
                <div style={{ display: 'grid', gap: 8 }} className="text-sm">
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="text-muted">Quốc gia</span>
                    <span style={{ fontWeight: 600 }}>{activeProduct.country}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="text-muted">Giao thức / Loại</span>
                    <span style={{ fontWeight: 600 }}>
                      {activeProduct.protocol} · {activeProduct.proxyType}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="text-muted">Đơn giá</span>
                    <span>{formatVnd(activeProduct.salePriceVnd)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="text-muted">Số lượng</span>
                    <span>{quantity}</span>
                  </div>
                </div>

                <div
                  style={{
                    paddingTop: 14,
                    borderTop: '1px solid var(--border-subtle)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'baseline'
                  }}
                >
                  <span style={{ fontWeight: 700 }}>Tổng thanh toán</span>
                  <span style={{ fontSize: '1.4rem', fontWeight: 800, color: 'var(--brand-blue)' }}>
                    {formatVnd(totalAmount)}
                  </span>
                </div>

                <button
                  type="submit"
                  className="btn btn-primary btn-lg btn-full"
                  disabled={
                    submitting ||
                    !catalog?.checkoutEnabled ||
                    activeProduct.availableStock < quantity
                  }
                >
                  <ShoppingCart size={17} />
                  <span>
                    {submitting
                      ? 'Đang giữ chỗ kho...'
                      : !catalog?.checkoutEnabled
                        ? 'Chưa cấu hình QR thanh toán'
                        : activeProduct.availableStock < quantity
                          ? 'Không đủ tồn kho'
                          : 'Tạo đơn & Thanh toán QR'}
                  </span>
                </button>

                <div className="text-xs text-muted" style={{ display: 'flex', gap: 8 }}>
                  <ShieldCheck size={16} color="var(--brand-emerald)" style={{ flexShrink: 0 }} />
                  <span>
                    Hệ thống sẽ khóa giữ chỗ chính xác {quantity} proxy cho bạn trong thời gian chờ chuyển khoản.
                  </span>
                </div>
              </>
            ) : (
              <p className="text-sm text-muted">Chọn gói sản phẩm để xem tổng tiền.</p>
            )}
          </div>
        </form>
      )}
    </CustomerShell>
  );
}

export default function CustomerBuyPage() {
  return (
    <Suspense fallback={<div style={{ padding: 32 }}>Đang tải...</div>}>
      <BuyInner />
    </Suspense>
  );
}
