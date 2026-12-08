'use client';

import React, { useEffect, useState } from 'react';
import { Save, Upload, ShieldAlert, CheckCircle2, AlertTriangle } from 'lucide-react';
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

export default function AdminSettingsPage() {
  const { toast } = useToast();
  const [settings, setSettings] = useState<PaymentSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [bankName, setBankName] = useState('');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [bankAccountHolder, setBankAccountHolder] = useState('');
  const [paymentInstructions, setPaymentInstructions] = useState('');
  const [reservationTtlMinutes, setReservationTtlMinutes] = useState(30);

  const [qrFile, setQrFile] = useState<File | null>(null);
  const [qrBust, setQrBust] = useState(0);

  const [pendingAction, setPendingAction] = useState<'bank' | 'qr' | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = () => {
    setLoading(true);
    setError('');
    apiFetch<PaymentSettings>('/api/admin/settings/payment')
      .then((res) => {
        setSettings(res);
        setBankName(res.bankName);
        setBankAccountNumber(res.bankAccountNumber);
        setBankAccountHolder(res.bankAccountHolder);
        setPaymentInstructions(res.paymentInstructions);
        setReservationTtlMinutes(res.reservationTtlMinutes);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải cấu hình thanh toán'))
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
      title="Cấu hình Mã QR & Tài khoản Ngân hàng"
      subtitle="Mọi thay đổi yêu cầu xác thực lại MFA (TOTP 6 số), xác nhận trước khi lưu và tự động ghi Audit Log"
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
