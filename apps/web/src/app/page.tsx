'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  ShieldCheck,
  Lock,
  QrCode,
  CheckCircle2,
  Database,
  Globe,
  FileText
} from 'lucide-react';
import { CountryFlag } from '@/components/BrandLogo';
import { PublicShell } from '@/components/PublicShell';
import { Skeleton } from '@/components/UiPrimitives';
import { apiFetch, formatVnd } from '@/lib/api';

interface CountrySummary {
  code: string;
  slug: string;
  nameVi: string;
  nameEn: string;
  region: string;
  cityHubs: string[];
  latencyLabel: string;
  descriptionVi: string;
  availableStock: number;
  minPriceVnd: number | null;
}

interface CatalogResponse {
  countries: CountrySummary[];
  checkoutEnabled: boolean;
}

export default function HomePage() {
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<CatalogResponse>('/api/public/catalog')
      .then(setCatalog)
      .catch(() => setCatalog(null))
      .finally(() => setLoading(false));
  }, []);

  const totalLiveStock = catalog
    ? catalog.countries.reduce((sum, c) => sum + c.availableStock, 0)
    : null;

  return (
    <PublicShell>
      <section className="hero-section">
        <div className="container">
          <div style={{ maxWidth: 780 }}>
            <h1 className="h1" style={{ color: '#ffffff' }}>
              Kho Proxy Tĩnh Riêng Biệt cho Doanh Nghiệp & Kỹ Sư Hệ Thống
            </h1>
            <p className="hero-sub">
              HanaProxy vận hành trực tiếp kho proxy riêng tại 5 khu vực chiến lược — Hoa Kỳ, Canada,
              Nhật Bản, Singapore và Mexico. Giữ chỗ nguyên tử không bán trùng, xác nhận thanh toán
              ngân hàng minh bạch và bảo mật thông tin đăng nhập bằng mã hóa AES-256-GCM.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 28 }}>
              <Link href="/customer/buy" className="btn btn-primary btn-lg">
                <span>Mua Proxy ngay</span>
                <ArrowRight size={18} />
              </Link>
              <Link
                href="/pricing"
                className="btn btn-lg"
                style={{
                  background: 'rgba(255,255,255,0.08)',
                  color: '#ffffff',
                  borderColor: 'rgba(148,163,184,0.3)'
                }}
              >
                Xem bảng giá & tồn kho thực
              </Link>
            </div>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 24,
                marginTop: 34,
                paddingTop: 24,
                borderTop: '1px solid rgba(148,163,184,0.18)',
                fontSize: '0.88rem',
                color: '#cbd5e1'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Database size={16} color="#22d3ee" />
                <span>
                  Tồn kho thực tế hiện tại:{' '}
                  <strong style={{ color: '#ffffff' }}>
                    {loading ? '...' : totalLiveStock !== null ? `${totalLiveStock.toLocaleString('vi-VN')} proxy` : 'Đang đồng bộ'}
                  </strong>
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Globe size={16} color="#34d399" />
                <span>5 quốc gia: US · CA · JP · SG · MX</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Lock size={16} color="#60a5fa" />
                <span>Đăng nhập Google OIDC · Không thu thập mật khẩu</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Live 5-Country Inventory Grid */}
      <section className="container" style={{ paddingTop: 64 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            flexWrap: 'wrap',
            gap: 16,
            marginBottom: 26
          }}
        >
          <div>
            <h2 className="h2">Kho Proxy theo 5 Quốc Gia</h2>
            <p className="text-muted text-sm" style={{ margin: '6px 0 0' }}>
              Số lượng tồn kho hiển thị trực tiếp từ cơ sở dữ liệu PostgreSQL, không dùng số liệu ảo.
            </p>
          </div>
          <Link href="/pricing" className="btn btn-secondary btn-sm">
            Xem tất cả gói <ArrowRight size={14} />
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="card card-body" style={{ display: 'grid', gap: 12 }}>
                <Skeleton height={24} width="60%" />
                <Skeleton height={16} width="80%" />
                <Skeleton height={32} />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-5">
            {(catalog?.countries ?? []).map((c) => (
              <Link
                key={c.code}
                href={`/proxy/${c.slug}`}
                className="card card-hover card-body"
                style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <CountryFlag code={c.code} size={28} />
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.98rem' }}>{c.nameVi}</div>
                      <div className="text-xs text-muted">{c.code} · {c.region}</div>
                    </div>
                  </div>
                </div>

                <div className="text-xs text-muted" style={{ minHeight: 38 }}>
                  {c.cityHubs.join(' · ')}
                </div>

                <div
                  style={{
                    marginTop: 'auto',
                    paddingTop: 12,
                    borderTop: '1px solid var(--border-subtle)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center'
                  }}
                >
                  <div>
                    <div className="text-xs text-muted">Từ</div>
                    <div style={{ fontWeight: 800, color: 'var(--brand-blue)' }}>
                      {c.minPriceVnd ? formatVnd(c.minPriceVnd) : 'Liên hệ'}
                    </div>
                  </div>
                  <span className={`badge ${c.availableStock > 0 ? 'badge-emerald' : 'badge-neutral'}`}>
                    {c.availableStock > 0 ? `Còn ${c.availableStock}` : 'Hết hàng'}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Transparent 4-Step Flow */}
      <section className="container" style={{ paddingTop: 72 }}>
        <div style={{ marginBottom: 28 }}>
          <h2 className="h2">Quy Trình Mua & Nhận Proxy Minh Bạch</h2>
          <p className="text-muted text-sm" style={{ margin: '6px 0 0' }}>
            Tối ưu cho độ chính xác tuyệt đối — kiểm soát kho nguyên tử và đối soát thủ công bởi quản trị viên.
          </p>
        </div>

        <div className="grid grid-4">
          {[
            {
              step: '01',
              icon: Lock,
              title: 'Đăng nhập Google',
              desc: 'Xác thực qua Google OAuth 2.0 / OIDC với phạm vi tối thiểu (openid, email, profile). Không cần tạo mật khẩu mới.'
            },
            {
              step: '02',
              icon: Database,
              title: 'Đặt đơn & Giữ chỗ kho',
              desc: 'Chọn quốc gia và số lượng. PostgreSQL khóa hàng nguyên tử giữ đúng số proxy cho đơn hàng của bạn.'
            },
            {
              step: '03',
              icon: QrCode,
              title: 'Chuyển khoản QR cố định',
              desc: 'Quét mã QR ngân hàng của HanaProxy, nhập đúng số tiền và nội dung chuyển khoản duy nhất rồi bấm "Tôi đã chuyển khoản".'
            },
            {
              step: '04',
              icon: CheckCircle2,
              title: 'Xác nhận & Giao Proxy',
              desc: 'Quản trị viên đối soát tiền thực tế và xác nhận giao. Proxy hiển thị ngay tại mục "Proxy của tôi" với tùy chọn tải TXT.'
            }
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.step} className="card card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 10,
                      background: 'var(--brand-blue-soft)',
                      color: 'var(--brand-blue)',
                      display: 'grid',
                      placeItems: 'center'
                    }}
                  >
                    <Icon size={20} />
                  </div>
                  <span className="mono text-xs text-muted" style={{ fontWeight: 700 }}>
                    BƯỚC {item.step}
                  </span>
                </div>
                <h3 className="h3">{item.title}</h3>
                <p className="text-muted text-sm" style={{ margin: 0 }}>
                  {item.desc}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Enterprise Security & Architecture Highlights */}
      <section className="container" style={{ paddingTop: 72 }}>
        <div className="grid grid-3">
          <div className="card card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <ShieldCheck size={24} color="var(--brand-emerald)" />
            <h3 className="h3">Không bao giờ bán trùng IP</h3>
            <p className="text-muted text-sm" style={{ margin: 0 }}>
              Mỗi yêu cầu đặt mua sử dụng giao dịch PostgreSQL kết hợp khóa mức dòng
              (<code className="mono">FOR UPDATE SKIP LOCKED</code>) và khóa idempotency. Không bao giờ phát sinh tồn kho âm hay giao trùng.
            </p>
          </div>
          <div className="card card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Lock size={24} color="var(--brand-blue)" />
            <h3 className="h3">Bảo vệ Credential cấp doanh nghiệp</h3>
            <p className="text-muted text-sm" style={{ margin: 0 }}>
              Tài khoản và mật khẩu proxy được mã hóa AES-256-GCM trong cơ sở dữ liệu, ẩn mặc định trên giao diện và không lưu trong bộ nhớ đệm CDN.
            </p>
          </div>
          <div className="card card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <FileText size={24} color="var(--brand-cyan)" />
            <h3 className="h3">Xuất định dạng chuẩn TXT</h3>
            <p className="text-muted text-sm" style={{ margin: 0 }}>
              Hỗ trợ chuẩn <code className="mono">IP:PORT:USERNAME:PASSWORD</code> cho cả IPv4 và IPv6, dễ dàng sao chép từng dòng hoặc tải file TXT toàn bộ proxy đã sở hữu.
            </p>
          </div>
        </div>
      </section>
    </PublicShell>
  );
}
