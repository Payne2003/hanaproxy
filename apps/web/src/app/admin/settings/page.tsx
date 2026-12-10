'use client';

import React, { useEffect, useState } from 'react';
import { Save, Upload, ShieldAlert, CheckCircle2, AlertTriangle, Plug, RefreshCw } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { useToast } from '@/components/Providers';
import { ConfirmDialog, ErrorState, Skeleton } from '@/components/UiPrimitives';
import { apiFetch } from '@/lib/api';

interface PaymentSettings {
  configured: boolean;
  qrFilePresent: boolean;
  bankDetailsPresent: boolean;
  bankName: string;
  bankAccountNumber: string;
  bankAccountHolder: string;
  paymentInstructions: string;
  qrImageUrl: string | null;
  reservationTtlMinutes: number;
}

interface Proxy6Status {
  configured: boolean;
  source: 'db' | 'env' | 'none';
  maskedKey: string | null;
  connected: boolean;
  userId: string | null;
  balance: string | null;
  currency: string | null;
  error: string | null;
}

export default function AdminSettingsPage() {
  const { toast } = useToast();
  const [settings, setSettings] = useState<PaymentSettings | null>(null);
  const [proxy6, setProxy6] = useState<Proxy6Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [bankName, setBankName] = useState('');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [bankAccountHolder, setBankAccountHolder] = useState('');
  const [paymentInstructions, setPaymentInstructions] = useState('');
  const [reservationTtlMinutes, setReservationTtlMinutes] = useState(30);

  const [proxy6KeyInput, setProxy6KeyInput] = useState('');
  const [qrFile, setQrFile] = useState<File | null>(null);
  const [qrBust, setQrBust] = useState(0);

  const [pendingAction, setPendingAction] = useState<'bank' | 'qr' | 'proxy6' | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = () => {
    setLoading(true);
    setError('');
    Promise.all([
      apiFetch<PaymentSettings>('/api/admin/settings/payment'),
      apiFetch<Proxy6Status>('/api/admin/settings/proxy6').catch(() => null)
    ])
      .then(([res, p6]) => {
        setSettings(res);
        setProxy6(p6);
        setBankName(res.bankName);
        setBankAccountNumber(res.bankAccountNumber);
        setBankAccountHolder(res.bankAccountHolder);
        setPaymentInstructions(res.paymentInstructions);
        setReservationTtlMinutes(res.reservationTtlMinutes);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải cấu hình'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const executeConfirmedChange = async () => {
    setSubmitting(true);
    try {
      if (pendingAction === 'bank') {
        const updated = await apiFetch<PaymentSettings>('/api/admin/settings/payment', {
          method: 'PUT',
          mfaCode: mfaCode.trim(),
          body: JSON.stringify({
            bankName,
            bankAccountNumber,
            bankAccountHolder,
            paymentInstructions,
            reservationTtlMinutes
          })
        });
        setSettings(updated);
        toast('Đã cập nhật thông tin ngân hàng & ghi nhận Audit Log', 'success');
      } else if (pendingAction === 'qr' && qrFile) {
        const form = new FormData();
        form.append('file', qrFile);
        form.append('mfaCode', mfaCode.trim());
        const updated = await apiFetch<PaymentSettings>('/api/admin/settings/payment/qr', {
          method: 'POST',
          mfaCode: mfaCode.trim(),
          body: form
        });
        setSettings(updated);
        setQrFile(null);
        setQrBust((n) => n + 1);
        toast('Đã thay thế ảnh mã QR thanh toán & ghi nhận Audit Log', 'success');
      } else if (pendingAction === 'proxy6') {
        const updatedP6 = await apiFetch<Proxy6Status>('/api/admin/settings/proxy6', {
          method: 'PUT',
          mfaCode: mfaCode.trim(),
          body: JSON.stringify({ apiKey: proxy6KeyInput.trim() })
        });
        setProxy6(updatedP6);
        setProxy6KeyInput('');
        toast(
          updatedP6.connected
            ? `Đã kết nối Proxy6.net thành công (Số dư: ${updatedP6.balance} ${updatedP6.currency})`
            : 'Đã xóa API Key Proxy6 lưu trong DB',
          'success'
        );
      }
      setPendingAction(null);
      setMfaCode('');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Cập nhật thất bại', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AdminShell
      title="Cấu hình Thanh toán QR & Kết nối Proxy6.net"
      subtitle="Mọi thay đổi yêu cầu xác thực lại MFA (TOTP 6 số), mã hóa AES-256-GCM và tự động ghi Audit Log"
    >
      {error && <ErrorState message={error} onRetry={load} />}

      {loading ? (
        <Skeleton height={260} />
      ) : (
        settings && (
          <div style={{ display: 'grid', gap: 22 }}>
            <div className={`alert ${settings.configured ? 'alert-success' : 'alert-warning'}`}>
              {settings.configured ? (
                <CheckCircle2 size={20} color="var(--brand-emerald)" style={{ flexShrink: 0 }} />
              ) : (
                <AlertTriangle size={20} color="var(--brand-amber)" style={{ flexShrink: 0 }} />
              )}
              <div className="text-sm">
                {settings.configured ? (
                  <>
                    <strong>Checkout QR đang hoạt động.</strong> Đơn hàng mới sẽ chụp snapshot thông tin tài khoản hiện tại để tránh nhầm lẫn nếu bạn thay đổi tài khoản sau này.
                  </>
                ) : (
                  <>
                    <strong>Chưa hoàn tất cấu hình thanh toán QR.</strong>{' '}
                    {!settings.qrFilePresent && 'Chưa có ảnh QR thật (tải lên bên dưới hoặc đặt tại apps/web/public/images/payment-qr.png). '}
                    {!settings.bankDetailsPresent && 'Chưa điền đủ tên ngân hàng, số tài khoản và chủ tài khoản.'}
                  </>
                )}
              </div>
            </div>

            {/* PROXY6.NET INTEGRATION CARD */}
            <div className="card card-body" style={{ display: 'grid', gap: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Plug size={20} color="var(--brand-cyan)" />
                  <div>
                    <h2 className="h3">Kết nối API Nhà cung cấp Proxy6.net (Tự động mua &amp; giao 1 chạm)</h2>
                    <div className="text-xs text-muted">
                      Hỗ trợ đủ IPv4 Riêng (v4), IPv4 Shared (v3) và IPv6 (v6) cho tất cả quốc gia Proxy6 đang có hàng.
                    </div>
                  </div>
                </div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={load}>
                  <RefreshCw size={14} /> Kiểm tra lại số dư
                </button>
              </div>

              {proxy6?.connected ? (
                <div className="alert alert-success" style={{ margin: 0 }}>
                  <CheckCircle2 size={18} color="var(--brand-emerald)" style={{ flexShrink: 0 }} />
                  <div className="text-sm">
                    <strong>Đã kết nối Proxy6.net</strong> (User ID: <span className="mono">{proxy6.userId}</span> · Key:{' '}
                    <span className="mono">{proxy6.maskedKey}</span> · Nguồn: {proxy6.source === 'db' ? 'Admin DB (AES-256-GCM)' : 'Biến môi trường PROXY6_API_KEY'}) —{' '}
                    Số dư ví hiện tại:{' '}
                    <strong style={{ color: 'var(--brand-emerald)', fontSize: '1rem' }}>
                      {proxy6.balance} {proxy6.currency}
                    </strong>
                  </div>
                </div>
              ) : proxy6?.configured ? (
                <div className="alert alert-danger" style={{ margin: 0 }}>
                  <AlertTriangle size={18} style={{ flexShrink: 0 }} />
                  <div className="text-sm">
                    <strong>Key Proxy6 đã lưu ({proxy6.maskedKey}) nhưng kết nối lỗi:</strong> {proxy6.error}
                  </div>
                </div>
              ) : (
                <div className="alert alert-info" style={{ margin: 0 }}>
                  <div className="text-sm">
                    Chưa cấu hình API Key Proxy6. Lấy key tại <strong>proxy6.net → Account → API</strong> rồi dán vào ô bên dưới (hoặc đặt biến <span className="mono">PROXY6_API_KEY</span> trên Railway).
                  </div>
                </div>
              )}

              <div className="grid grid-3" style={{ alignItems: 'end', gap: 12 }}>
                <div className="field" style={{ gridColumn: 'span 2' }}>
                  <label className="label" htmlFor="st-p6">
                    Proxy6 Secret API Key (mã hóa AES-256-GCM phía máy chủ, để trống nếu muốn xóa key trong DB)
                  </label>
                  <input
                    id="st-p6"
                    type="password"
                    className="input mono"
                    placeholder="Ví dụ: a1b2c3d4e5-f6g7h8i9j0-k1l2m3n4o5"
                    value={proxy6KeyInput}
                    onChange={(e) => setProxy6KeyInput(e.target.value)}
                  />
                </div>
                <div>
                  <button
                    type="button"
                    className="btn btn-primary btn-full"
                    onClick={() => setPendingAction('proxy6')}
                  >
                    <Save size={16} /> Lưu &amp; Kết nối Proxy6 (MFA)
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-2" style={{ alignItems: 'start' }}>
              <div className="card card-body" style={{ display: 'grid', gap: 16 }}>
                <h2 className="h3">Thông tin chuyển khoản ngân hàng</h2>
                <div className="field">
                  <label className="label" htmlFor="st-bank">Tên ngân hàng (BANK_NAME)</label>
                  <input
                    id="st-bank"
                    className="input"
                    placeholder="Ví dụ: Vietcombank / MB Bank / Techcombank"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="st-acc">Số tài khoản (BANK_ACCOUNT_NUMBER)</label>
                  <input
                    id="st-acc"
                    className="input mono"
                    value={bankAccountNumber}
                    onChange={(e) => setBankAccountNumber(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="st-holder">Chủ tài khoản (BANK_ACCOUNT_HOLDER)</label>
                  <input
                    id="st-holder"
                    className="input"
                    value={bankAccountHolder}
                    onChange={(e) => setBankAccountHolder(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="st-inst">Hướng dẫn thanh toán (PAYMENT_INSTRUCTIONS)</label>
                  <textarea
                    id="st-inst"
                    className="textarea"
                    value={paymentInstructions}
                    onChange={(e) => setPaymentInstructions(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="st-ttl">Thời gian giữ chỗ đơn hàng (phút)</label>
                  <input
                    id="st-ttl"
                    type="number"
                    className="input"
                    min={5}
                    max={180}
                    value={reservationTtlMinutes}
                    onChange={(e) => setReservationTtlMinutes(Number(e.target.value))}
                  />
                </div>
                <div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setPendingAction('bank')}
                  >
                    <Save size={16} /> Lưu thông tin ngân hàng (Yêu cầu MFA)
                  </button>
                </div>
              </div>

              <div className="card card-body" style={{ display: 'grid', gap: 16 }}>
                <h2 className="h3">Ảnh Mã QR Ngân Hàng Cố Định</h2>
                <div
                  style={{
                    padding: 20,
                    borderRadius: 12,
                    border: '1px dashed var(--border-strong)',
                    textAlign: 'center',
                    background: 'var(--bg-subtle)'
                  }}
                >
                  {settings.qrImageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={`${settings.qrImageUrl}?v=${qrBust}`}
                      alt="Ảnh QR thanh toán hiện tại"
                      style={{
                        maxWidth: 240,
                        width: '100%',
                        borderRadius: 10,
                        background: '#ffffff',
                        padding: 8
                      }}
                    />
                  ) : (
                    <div className="text-sm text-muted">
                      Chưa có ảnh QR thật. Không hiển thị QR giả.
                    </div>
                  )}
                </div>

                <div className="field">
                  <label className="label" htmlFor="st-qr">Chọn ảnh QR ngân hàng mới (PNG / JPG / WebP)</label>
                  <input
                    id="st-qr"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="input"
                    onChange={(e) => setQrFile(e.target.files?.[0] ?? null)}
                  />
                </div>

                <div>
                  <button
                    type="button"
                    className="btn btn-emerald"
                    disabled={!qrFile}
                    onClick={() => setPendingAction('qr')}
                  >
                    <Upload size={16} /> Cập nhật ảnh QR (Yêu cầu MFA)
                  </button>
                </div>
              </div>
            </div>
          </div>
        )
      )}

      <ConfirmDialog
        open={Boolean(pendingAction)}
        title="Xác thực lại Super Admin MFA"
        description={
          pendingAction === 'bank'
            ? `Xác nhận thay đổi thông tin ngân hàng thành ${bankName} — STK ${bankAccountNumber} (${bankAccountHolder}). Mọi đơn cũ giữ nguyên snapshot thanh toán đã chụp.`
            : pendingAction === 'proxy6'
              ? proxy6KeyInput.trim()
                ? 'Hệ thống sẽ kiểm tra kết nối trực tiếp tới Proxy6.net và lưu API Key bằng mã hóa AES-256-GCM.'
                : 'Xác nhận xóa Proxy6 API Key đang lưu trong cơ sở dữ liệu.'
              : 'Xác nhận thay thế ảnh mã QR ngân hàng cố định cho các đơn hàng mới.'
        }
        confirmLabel="Xác nhận & Lưu thay đổi"
        variant="primary"
        loading={submitting}
        onConfirm={() => void executeConfirmedChange()}
        onCancel={() => {
          setPendingAction(null);
          setMfaCode('');
        }}
      >
        <div className="field">
          <label className="label" htmlFor="reauth-mfa" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldAlert size={15} color="var(--brand-amber)" /> Nhập mã TOTP Authenticator (6 chữ số)
          </label>
          <input
            id="reauth-mfa"
            className="input mono"
            inputMode="numeric"
            maxLength={6}
            placeholder="000000"
            value={mfaCode}
            onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            required
          />
        </div>
      </ConfirmDialog>
    </AdminShell>
  );
}
