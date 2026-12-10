'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, ArrowRight, AlertTriangle } from 'lucide-react';
import { CountryFlag } from '@/components/BrandLogo';
import { PublicShell } from '@/components/PublicShell';
import { EmptyState, ErrorState, Skeleton } from '@/components/UiPrimitives';
import { apiFetch, formatVnd } from '@/lib/api';

interface ProductItem {
  id: string;
  country: string;
  name: string;
  slug: string;
  protocol: string;
  proxyType: string;
  durationDays: number;
  salePriceVnd: number;
  description: string;
  features: string[];
  availableStock: number;
}

interface CatalogRes {
  countries?: Array<{ code: string; nameVi: string }>;
  products: ProductItem[];
  checkoutEnabled: boolean;
}

export default function PricingPage() {
  const [data, setData] = useState<CatalogRes | null>(null);
  const [filter, setFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<CatalogRes>('/api/public/catalog')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải bảng giá'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const dynamicCountries = Array.from(
    new Set(['US', 'CA', 'JP', 'SG', 'MX', ...(data?.products ?? []).map((p) => p.country)])
  );
  const countryFilters = ['ALL', ...dynamicCountries];

  const items = (data?.products ?? []).filter((p) => filter === 'ALL' || p.country === filter);

  return (
    <PublicShell>
      <div className="container" style={{ paddingTop: 48 }}>
        <div style={{ maxWidth: 700, marginBottom: 28 }}>
          <h1 className="h1" style={{ fontSize: 'clamp(1.8rem, 3vw, 2.5rem)' }}>
            Bảng Giá &amp; Tồn Kho Thực Tế
          </h1>
          <p className="text-muted" style={{ marginTop: 10 }}>
            Giá bán và số lượng khả dụng được đồng bộ trực tiếp từ kho quản trị BuyProxy. Không phí ẩn, không tự động gia hạn ngoài ý muốn.
          </p>
        </div>

        {data && !data.checkoutEnabled && (
          <div className="alert alert-warning" style={{ marginBottom: 24 }}>
            <AlertTriangle size={20} color="var(--brand-amber)" style={{ flexShrink: 0 }} />
            <div>
              <strong>Hệ thống thanh toán đang chờ quản trị viên cấu hình ảnh QR ngân hàng.</strong>{' '}
              Bạn vẫn có thể xem bảng giá và tồn kho hiện tại; chức năng đặt mua sẽ mở ngay khi QR thanh toán thật được cập nhật.
            </div>
          </div>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 28 }}>
          {countryFilters.map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => setFilter(code)}
              className={`btn btn-sm ${filter === code ? 'btn-primary' : 'btn-secondary'}`}
            >
              {code !== 'ALL' && <CountryFlag code={code} size={18} />}
              <span>{code === 'ALL' ? `Tất cả quốc gia (${dynamicCountries.length})` : code}</span>
            </button>
          ))}
        </div>

        {error && <ErrorState message={error} onRetry={load} />}

        {loading ? (
          <div className="grid grid-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="card card-body" style={{ display: 'grid', gap: 12 }}>
                <Skeleton height={24} width="70%" />
                <Skeleton height={34} width="45%" />
                <Skeleton height={80} />
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="card">
            <EmptyState
              title="Chưa có gói sản phẩm phù hợp"
              description="Quản trị viên chưa kích hoạt gói proxy cho khu vực bạn đã chọn."
            />
          </div>
        ) : (
          <div className="grid grid-3">
            {items.map((p) => (
              <div
                key={p.id}
                className="card card-hover card-body"
                style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <CountryFlag code={p.country} size={26} />
                    <span className="badge badge-blue">
                      {p.protocol} · {p.proxyType}
                    </span>
                  </div>
                  <span className={`badge ${p.availableStock > 0 ? 'badge-emerald' : 'badge-neutral'}`}>
                    Còn {p.availableStock} IP
                  </span>
                </div>

                <div>
                  <h2 className="h3">{p.name}</h2>
                  <p className="text-muted text-sm" style={{ margin: '6px 0 0' }}>
                    {p.description}
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                  <span style={{ fontSize: '1.75rem', fontWeight: 800, color: 'var(--brand-blue)' }}>
                    {formatVnd(p.salePriceVnd)}
                  </span>
                  <span className="text-xs text-muted">/ proxy / {p.durationDays} ngày</span>
                </div>

                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
                  {(Array.isArray(p.features) ? p.features : []).map((f, idx) => (
                    <li key={idx} className="text-sm" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Check size={15} color="var(--brand-emerald)" style={{ flexShrink: 0 }} />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>

                <div style={{ marginTop: 'auto', paddingTop: 10 }}>
                  <Link
                    href={`/customer/buy?country=${p.country}&productId=${p.id}`}
                    className={`btn btn-full ${p.availableStock > 0 ? 'btn-primary' : 'btn-secondary'}`}
                  >
                    <span>{p.availableStock > 0 ? 'Đặt mua ngay' : 'Xem chi tiết'}</span>
                    <ArrowRight size={15} />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </PublicShell>
  );
}
