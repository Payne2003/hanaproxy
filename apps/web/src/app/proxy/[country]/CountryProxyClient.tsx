'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowRight, CheckCircle2, MapPin, Server } from 'lucide-react';
import { CountryFlag } from '@/components/BrandLogo';
import { PublicShell } from '@/components/PublicShell';
import { ErrorState, Skeleton } from '@/components/UiPrimitives';
import { apiFetch, formatVnd } from '@/lib/api';

interface CountryDetailRes {
  country: {
    code: string;
    slug: string;
    nameVi: string;
    nameEn: string;
    region: string;
    cityHubs: string[];
    latencyLabel: string;
    descriptionVi: string;
    useCasesVi: string[];
    availableStock: number;
  };
  products: Array<{
    id: string;
    name: string;
    protocol: string;
    proxyType: string;
    durationDays: number;
    salePriceVnd: number;
    description: string;
    availableStock: number;
  }>;
  checkoutEnabled: boolean;
}

const OTHER_COUNTRIES = [
  { code: 'US', label: 'Hoa Kỳ' },
  { code: 'CA', label: 'Canada' },
  { code: 'JP', label: 'Nhật Bản' },
  { code: 'SG', label: 'Singapore' },
  { code: 'MX', label: 'Mexico' }
];

export function CountryProxyClient({ initialCountry }: { initialCountry: string }) {
  const pathname = usePathname();
  const [code, setCode] = useState<string>(() =>
    initialCountry && initialCountry !== '_' ? initialCountry.toLowerCase() : ''
  );
  const [data, setData] = useState<CountryDetailRes | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const seg = (pathname || '').split('/').filter(Boolean)[1]?.toLowerCase() || '';
    const resolved = /^[a-z]{2}$/.test(seg)
      ? seg
      : initialCountry && initialCountry !== '_'
        ? initialCountry.toLowerCase()
        : 'us';
    if (resolved !== code) {
      setCode(resolved);
    }
  }, [pathname, initialCountry, code]);

  useEffect(() => {
    if (!code) return;
    setLoading(true);
    setError('');
    apiFetch<CountryDetailRes>(`/api/public/countries/${code}`)
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Không tìm thấy quốc gia'))
      .finally(() => setLoading(false));
  }, [code]);

  return (
    <PublicShell>
      <div className="container" style={{ paddingTop: 42 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 24 }}>
          {OTHER_COUNTRIES.map((c) => (
            <Link
              key={c.code}
              href={`/proxy/${c.code.toLowerCase()}`}
              className={`btn btn-sm ${c.code.toLowerCase() === code ? 'btn-primary' : 'btn-secondary'}`}
            >
              <CountryFlag code={c.code} size={18} />
              <span>
                {c.label} ({c.code})
              </span>
            </Link>
          ))}
        </div>

        {error && <ErrorState message={error} />}

        {loading ? (
          <div style={{ display: 'grid', gap: 16 }}>
            <Skeleton height={44} width="50%" />
            <Skeleton height={180} />
          </div>
        ) : (
          data && (
            <div style={{ display: 'grid', gap: 28 }}>
              <div className="card card-body" style={{ display: 'grid', gap: 16 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 16
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    <CountryFlag code={data.country.code} size={42} />
                    <div>
                      <h1 className="h2">
                        Proxy {data.country.nameVi} ({data.country.code})
                      </h1>
                      <div className="text-sm text-muted">
                        {data.country.nameEn} · {data.country.region} · {data.country.latencyLabel}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span
                      className={`badge ${data.country.availableStock > 0 ? 'badge-emerald' : 'badge-neutral'}`}
                    >
                      <Server size={13} /> Tồn kho hiện tại: {data.country.availableStock} proxy
                    </span>
                    <Link href={`/customer/buy?country=${data.country.code}`} className="btn btn-primary">
                      Mua Proxy {data.country.code} <ArrowRight size={15} />
                    </Link>
                  </div>
                </div>

                <p className="text-muted" style={{ margin: 0 }}>
                  {data.country.descriptionVi}
                </p>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  {data.country.cityHubs.map((city) => (
                    <span key={city} className="badge badge-neutral">
                      <MapPin size={13} /> {city}
                    </span>
                  ))}
                </div>
              </div>

              <div className="grid grid-2">
                <div className="card card-body">
                  <h2 className="h3" style={{ marginBottom: 14 }}>
                    Gói sản phẩm tại {data.country.nameVi}
                  </h2>
                  <div style={{ display: 'grid', gap: 14 }}>
                    {data.products.map((p) => (
                      <div
                        key={p.id}
                        style={{
                          padding: 16,
                          borderRadius: 10,
                          border: '1px solid var(--border-subtle)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 12
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 700 }}>{p.name}</div>
                          <div className="text-xs text-muted">
                            {p.protocol} · {p.proxyType} · {p.durationDays} ngày · Còn {p.availableStock} IP
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          <span style={{ fontWeight: 800, color: 'var(--brand-blue)' }}>
                            {formatVnd(p.salePriceVnd)}
                          </span>
                          <Link
                            href={`/customer/buy?country=${data.country.code}&productId=${p.id}`}
                            className="btn btn-primary btn-sm"
                          >
                            Chọn mua
                          </Link>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="card card-body">
                  <h2 className="h3" style={{ marginBottom: 14 }}>
                    Trường hợp sử dụng phổ biến
                  </h2>
                  <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 12 }}>
                    {data.country.useCasesVi.map((u, i) => (
                      <li key={i} className="text-sm" style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                        <CheckCircle2 size={17} color="var(--brand-emerald)" style={{ flexShrink: 0, marginTop: 2 }} />
                        <span>{u}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="alert alert-info" style={{ marginTop: 20, fontSize: '0.84rem' }}>
                    <div>
                      Định dạng bàn giao: <code className="mono">IP:PORT:USERNAME:PASSWORD</code> (hỗ trợ cả IPv4 &amp;
                      IPv6). Thông tin chỉ hiển thị cho chủ đơn hàng sau khi quản trị viên xác nhận thanh toán và giao
                      proxy.
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )
        )}
      </div>
    </PublicShell>
  );
}
