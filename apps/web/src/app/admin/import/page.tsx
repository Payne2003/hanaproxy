'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Upload, Eye, CheckCircle2, AlertTriangle } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { useToast } from '@/components/Providers';
import { StatusBadge } from '@/components/UiPrimitives';
import { apiFetch } from '@/lib/api';

interface PreviewRes {
  totalLines: number;
  validLines: number;
  invalidLines: number;
  duplicateInFile: number;
  duplicateInDb: number;
  estimatedNewImports: number;
  previewRows: Array<{
    lineNumber: number;
    host: string;
    port: number;
    ipVersion: number;
    usernameMasked: string;
  }>;
  invalidSamples: Array<{ lineNumber: number; error: string }>;
}

interface BatchStatus {
  id: string;
  status: string;
  totalLines: number;
  importedCount: number;
  duplicateCount: number;
  invalidCount: number;
}

export default function AdminImportPage() {
  const { toast } = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [country, setCountry] = useState('US');
  const [protocol, setProtocol] = useState('HTTP');
  const [proxyType, setProxyType] = useState('DATACENTER');
  const [costPriceVnd, setCostPriceVnd] = useState(22000);
  const [salePriceVnd, setSalePriceVnd] = useState(45000);
  const [expiresAt, setExpiresAt] = useState('');

  const [preview, setPreview] = useState<PreviewRes | null>(null);
  const [activeBatch, setActiveBatch] = useState<BatchStatus | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handlePreview = async () => {
    if (!file) {
      toast('Vui lòng chọn file TXT trước', 'warning');
      return;
    }
    setLoadingPreview(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await apiFetch<PreviewRes>('/api/admin/imports/preview', {
        method: 'POST',
        body: form
      });
      setPreview(res);
      toast(`Đã phân tích ${res.totalLines} dòng TXT`, 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Preview file TXT thất bại', 'error');
    } finally {
      setLoadingPreview(false);
    }
  };

  const pollBatch = (batchId: string) => {
    const timer = window.setInterval(async () => {
      try {
        const st = await apiFetch<BatchStatus>(`/api/admin/imports/${batchId}`);
        setActiveBatch(st);
        if (st.status === 'COMPLETED' || st.status === 'FAILED') {
          window.clearInterval(timer);
          toast(
            st.status === 'COMPLETED'
              ? `Nhập kho hoàn tất: ${st.importedCount} proxy mới`
              : 'Lô nhập kho gặp lỗi',
            st.status === 'COMPLETED' ? 'success' : 'error'
          );
        }
      } catch {
        window.clearInterval(timer);
      }
    }, 1500);
  };

  const handleConfirmImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      toast('Vui lòng chọn file TXT', 'warning');
      return;
    }
    setSubmitting(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('country', country);
      form.append('protocol', protocol);
      form.append('proxyType', proxyType);
      form.append('costPriceVnd', String(costPriceVnd));
      form.append('salePriceVnd', String(salePriceVnd));
      if (expiresAt) {
        form.append('expiresAt', new Date(expiresAt).toISOString());
      }

      const batch = await apiFetch<BatchStatus>('/api/admin/imports', {
        method: 'POST',
        body: form
      });
      setActiveBatch(batch);
      toast('Đã đưa file TXT vào hàng đợi BullMQ inventory-import', 'success');
      pollBatch(batch.id);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Nhập kho thất bại', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AdminShell
      title="Nhập kho Proxy bằng TXT"
      subtitle="Định dạng mỗi dòng: IP:PORT:USERNAME:PASSWORD (hỗ trợ IPv4 & IPv6). Xử lý streaming qua BullMQ worker, lưu ngoài thư mục public."
    >
      <div style={{ display: 'grid', gap: 22 }}>
        <form onSubmit={handleConfirmImport} className="card card-body" style={{ display: 'grid', gap: 18 }}>
          <div className="grid grid-3">
            <div className="field">
              <label className="label" htmlFor="imp-file">File TXT Proxy</label>
              <input
                id="imp-file"
                type="file"
                accept=".txt,text/plain"
                className="input"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setPreview(null);
                }}
                required
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="imp-country">Quốc gia nhập kho (Mã ISO2, VD: US, JP, DE, GB)</label>
              <input
                id="imp-country"
                className="input mono"
                maxLength={2}
                style={{ textTransform: 'uppercase' }}
                list="import-iso2-list"
                value={country}
                onChange={(e) => setCountry(e.target.value.toUpperCase())}
                required
              />
              <datalist id="import-iso2-list">
                <option value="US">US — Hoa Kỳ</option>
                <option value="CA">CA — Canada</option>
                <option value="JP">JP — Nhật Bản</option>
                <option value="SG">SG — Singapore</option>
                <option value="MX">MX — Mexico</option>
                <option value="DE">DE — Đức</option>
                <option value="GB">GB — Vương quốc Anh</option>
                <option value="FR">FR — Pháp</option>
                <option value="NL">NL — Hà Lan</option>
                <option value="KR">KR — Hàn Quốc</option>
              </datalist>
            </div>

            <div className="field">
              <label className="label" htmlFor="imp-proto">Protocol</label>
              <select
                id="imp-proto"
                className="select"
                value={protocol}
                onChange={(e) => setProtocol(e.target.value)}
              >
                <option value="HTTP">HTTP</option>
                <option value="HTTPS">HTTPS</option>
                <option value="SOCKS5">SOCKS5</option>
              </select>
            </div>

            <div className="field">
              <label className="label" htmlFor="imp-type">Loại proxy</label>
              <select
                id="imp-type"
                className="select"
                value={proxyType}
                onChange={(e) => setProxyType(e.target.value)}
              >
                <option value="DATACENTER">DATACENTER</option>
                <option value="ISP">ISP</option>
                <option value="RESIDENTIAL">RESIDENTIAL</option>
                <option value="MOBILE">MOBILE</option>
              </select>
            </div>

            <div className="field">
              <label className="label" htmlFor="imp-cost">Giá vốn mỗi proxy (VND)</label>
              <input
                id="imp-cost"
                type="number"
                className="input"
                min={0}
                value={costPriceVnd}
                onChange={(e) => setCostPriceVnd(Number(e.target.value))}
                required
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="imp-sale">Giá bán mỗi proxy (VND)</label>
              <input
                id="imp-sale"
                type="number"
                className="input"
                min={1000}
                value={salePriceVnd}
                onChange={(e) => setSalePriceVnd(Number(e.target.value))}
                required
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="imp-exp">Ngày hết hạn (tùy chọn)</label>
              <input
                id="imp-exp"
                type="date"
                className="input"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
              />
            </div>
          </div>

          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!file || loadingPreview}
              onClick={() => void handlePreview()}
            >
              <Eye size={16} />
              <span>{loadingPreview ? 'Đang kiểm tra...' : 'Preview & kiểm tra lỗi/trùng'}</span>
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!file || submitting}
            >
              <Upload size={16} />
              <span>{submitting ? 'Đang gửi vào queue...' : 'Xác nhận nhập kho'}</span>
            </button>
            <Link href="/admin/import-history" className="btn btn-ghost">
              Xem lịch sử nhập →
            </Link>
          </div>
        </form>

        {activeBatch && (
          <div className="card card-body" style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                <CheckCircle2 size={18} color="var(--brand-emerald)" />
                Tiến trình lô nhập <code className="mono">{activeBatch.id.slice(0, 8)}</code>
              </div>
              <StatusBadge status={activeBatch.status} />
            </div>
            <div className="grid grid-4">
              <div className="text-sm">Tổng dòng: <strong>{activeBatch.totalLines}</strong></div>
              <div className="text-sm">Đã nhập mới: <strong style={{ color: 'var(--brand-emerald)' }}>{activeBatch.importedCount}</strong></div>
              <div className="text-sm">Trùng lặp: <strong>{activeBatch.duplicateCount}</strong></div>
              <div className="text-sm">Dòng lỗi: <strong style={{ color: 'var(--brand-rose)' }}>{activeBatch.invalidCount}</strong></div>
            </div>
          </div>
        )}

        {preview && (
          <div className="card card-body" style={{ display: 'grid', gap: 16 }}>
            <h2 className="h3">Kết quả Preview & Kiểm tra trước khi nhập</h2>
            <div className="grid grid-5">
              <div className="card kpi-card">
                <span className="kpi-label">Tổng dòng</span>
                <span className="kpi-value">{preview.totalLines}</span>
              </div>
              <div className="card kpi-card">
                <span className="kpi-label">Hợp lệ</span>
                <span className="kpi-value" style={{ color: 'var(--brand-emerald)' }}>{preview.validLines}</span>
              </div>
              <div className="card kpi-card">
                <span className="kpi-label">Trùng trong file</span>
                <span className="kpi-value">{preview.duplicateInFile}</span>
              </div>
              <div className="card kpi-card">
                <span className="kpi-label">Đã tồn tại trong kho</span>
                <span className="kpi-value">{preview.duplicateInDb}</span>
              </div>
              <div className="card kpi-card">
                <span className="kpi-label">Dòng lỗi</span>
                <span className="kpi-value" style={{ color: 'var(--brand-rose)' }}>{preview.invalidLines}</span>
              </div>
            </div>

            {preview.invalidSamples.length > 0 && (
              <div className="alert alert-warning">
                <AlertTriangle size={18} color="var(--brand-amber)" style={{ flexShrink: 0 }} />
                <div className="text-sm">
                  <strong>Phát hiện dòng lỗi:</strong>{' '}
                  {preview.invalidSamples.slice(0, 10).map((s) => `Dòng ${s.lineNumber} (${s.error})`).join(', ')}
                </div>
              </div>
            )}

            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Dòng</th>
                    <th>Host / IP</th>
                    <th>Port</th>
                    <th>IP Version</th>
                    <th>Username (đã che)</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.previewRows.map((r) => (
                    <tr key={r.lineNumber}>
                      <td className="mono">{r.lineNumber}</td>
                      <td className="mono">{r.host}</td>
                      <td className="mono">{r.port}</td>
                      <td>IPv{r.ipVersion}</td>
                      <td className="mono">{r.usernameMasked}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </AdminShell>
  );
}
