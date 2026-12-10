'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Download, Eye, EyeOff, Copy } from 'lucide-react';
import { CountryFlag } from '@/components/BrandLogo';
import { CustomerShell } from '@/components/CustomerShell';
import { useToast } from '@/components/Providers';
import {
  EmptyState,
  ErrorState,
  Skeleton,
  StatusBadge
} from '@/components/UiPrimitives';
import { apiFetch, formatDateTime } from '@/lib/api';

interface OwnedProxy {
  id: string;
  country: string;
  host: string;
  port: number;
  ipVersion: number;
  username: string;
  passwordMasked: string;
  protocol: string;
  proxyType: string;
  status: string;
  orderCode: string | null;
  deliveredAt: string | null;
  expiresAt: string | null;
}

export default function CustomerProxiesPage() {
  const { toast } = useToast();
  const [proxies, setProxies] = useState<OwnedProxy[]>([]);
  const [revealedPasswords, setRevealedPasswords] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [countryFilter, setCountryFilter] = useState('ALL');

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<{ proxies: OwnedProxy[] }>('/api/customer/proxies')
      .then((res) => setProxies(res.proxies))
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải danh sách proxy'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleToggleReveal = async (id: string) => {
    if (revealedPasswords[id]) {
      setRevealedPasswords((prev) => {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
      return;
    }
    try {
      const res = await apiFetch<{ password: string }>(`/api/customer/proxies/${id}/reveal`);
      setRevealedPasswords((prev) => ({ ...prev, [id]: res.password }));
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Không thể hiển thị mật khẩu', 'error');
    }
  };

  const handleCopyProxyLine = async (p: OwnedProxy) => {
    try {
      let pwd = revealedPasswords[p.id];
      if (!pwd) {
        const res = await apiFetch<{ password: string }>(`/api/customer/proxies/${p.id}/reveal`);
        pwd = res.password;
      }
      const hostFmt = p.ipVersion === 6 || p.host.includes(':') ? `[${p.host}]` : p.host;
      await navigator.clipboard.writeText(`${hostFmt}:${p.port}:${p.username}:${pwd}`);
      toast('Đã sao chép dòng proxy theo chuẩn IP:PORT:USER:PASS', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Sao chép thất bại', 'error');
    }
  };

  const filtered = proxies.filter((p) => countryFilter === 'ALL' || p.country === countryFilter);
  const ownedCountries = Array.from(
    new Set(['US', 'CA', 'JP', 'SG', 'MX', ...proxies.map((p) => p.country)])
  );

  return (
    <CustomerShell
      title="Proxy của tôi"
      subtitle="Mật khẩu được ẩn mặc định và giải mã trực tiếp theo quyền sở hữu của bạn"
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
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {['ALL', ...ownedCountries].map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCountryFilter(c)}
              className={`btn btn-sm ${countryFilter === c ? 'btn-primary' : 'btn-secondary'}`}
            >
              {c === 'ALL' ? 'Tất cả' : c}
            </button>
          ))}
        </div>

        {proxies.length > 0 && (
          <a
            href={`/api/customer/proxies/export${countryFilter !== 'ALL' ? `?country=${countryFilter}` : ''}`}
            className="btn btn-emerald btn-sm"
          >
            <Download size={15} />
            <span>Tải file TXT</span>
          </a>
        )}
      </div>

      <div className="card">
        {loading ? (
          <div className="card-body" style={{ display: 'grid', gap: 12 }}>
            <Skeleton height={38} />
            <Skeleton height={38} />
            <Skeleton height={38} />
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            title="Chưa có proxy nào được bàn giao"
            description="Proxy sẽ xuất hiện tại đây ngay sau khi Super Admin xác nhận thanh toán và xác nhận giao đơn hàng của bạn."
            action={
              <Link href="/customer/buy" className="btn btn-primary btn-sm">
                Mua Proxy ngay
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
                  <th>Username</th>
                  <th>Password</th>
                  <th>Protocol</th>
                  <th>Hết hạn</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => {
                  const revealed = revealedPasswords[p.id];
                  return (
                    <tr key={p.id}>
                      <td>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <CountryFlag code={p.country} size={20} />
                          <strong>{p.country}</strong>
                        </span>
                      </td>
                      <td className="mono">{p.host}</td>
                      <td className="mono">{p.port}</td>
                      <td className="mono">{p.username}</td>
                      <td className="mono">
                        <span style={{ marginRight: 8 }}>{revealed ?? p.passwordMasked}</span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: 4 }}
                          onClick={() => void handleToggleReveal(p.id)}
                          aria-label={revealed ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                        >
                          {revealed ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      </td>
                      <td>
                        <span className="badge badge-blue">{p.protocol}</span>
                      </td>
                      <td className="text-xs text-muted">{formatDateTime(p.expiresAt)}</td>
                      <td>
                        <StatusBadge status={p.status} />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void handleCopyProxyLine(p)}
                        >
                          <Copy size={14} /> Sao chép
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
    </CustomerShell>
  );
}
