'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Truck, CheckCircle2, FileUp, KeyRound } from 'lucide-react';
import { AdminShell } from '@/components/AdminShell';
import { CountryFlag } from '@/components/BrandLogo';
import { useToast } from '@/components/Providers';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Skeleton,
  StatusBadge
} from '@/components/UiPrimitives';
import { apiFetch, formatDateTime, formatVnd } from '@/lib/api';

interface DeliveryOrder {
  id: string;
  orderCode: string;
  country: string;
  protocol: string;
  proxyType: string;
  quantity: number;
  unitCostVnd?: number;
  totalAmountVnd: number;
  fulfillmentMode?: string;
  proxy6Version?: number | null;
  fulfillmentError?: string | null;
  status: string;
  paidAt: string | null;
  customer: { email: string; fullName: string };
}

export default function AdminDeliveryPage() {
  const { toast } = useToast();
  const [orders, setOrders] = useState<DeliveryOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [target, setTarget] = useState<DeliveryOrder | null>(null);
  const [forceManualModal, setForceManualModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Manual fulfillment modal fields
  const [proxyLines, setProxyLines] = useState('');
  const [costPriceVnd, setCostPriceVnd] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const load = () => {
    setLoading(true);
    setError('');
    Promise.all([
      apiFetch<{ orders: DeliveryOrder[] }>('/api/admin/orders?status=PAID'),
      apiFetch<{ orders: DeliveryOrder[] }>('/api/admin/orders?status=DELIVERING')
    ])
      .then(([paidRes, delRes]) => setOrders([...paidRes.orders, ...delRes.orders]))
      .catch((err) => setError(err instanceof Error ? err.message : 'Lỗi tải danh sách chờ giao'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const openDeliveryModal = (order: DeliveryOrder, manualOverride = false) => {
    setTarget(order);
    setForceManualModal(manualOverride);
    setProxyLines('');
    setCostPriceVnd(order.unitCostVnd !== undefined ? String(order.unitCostVnd) : '');
    setExpiresAt('');
  };

  const nonEmptyLineCount = proxyLines
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean).length;

  const isManualTarget = target?.fulfillmentMode === 'MANUAL' || forceManualModal;

  useEffect(() => {
    if (!isManualTarget) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) setTarget(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isManualTarget, submitting]);

  const handleLoadTxtFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setProxyLines(text.trim());
      toast(`Đã nạp nội dung từ ${file.name} để kiểm tra trước khi giao`, 'info');
    } catch {
      toast('Không thể đọc file TXT', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleConfirmDelivery = async () => {
    if (!target) return;
    setSubmitting(true);
    try {
      if (isManualTarget) {
        const payload: { proxyLines: string; costPriceVnd?: number; expiresAt?: string } = {
          proxyLines
        };
        if (costPriceVnd.trim() !== '') {
          const parsedCost = Number.parseInt(costPriceVnd.trim(), 10);
          if (!Number.isNaN(parsedCost) && parsedCost >= 0) {
            payload.costPriceVnd = parsedCost;
          }
        }
        if (expiresAt.trim()) {
          payload.expiresAt = new Date(`${expiresAt.trim()}T23:59:59Z`).toISOString();
        }
        await apiFetch(`/api/admin/orders/${target.id}/confirm-delivery`, {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        toast(
          `Đã mã hóa và giao thành công ${target.quantity} proxy thật cho đơn ${target.orderCode}!`,
          'success'
        );
      } else {
        await apiFetch(`/api/admin/orders/${target.id}/confirm-delivery`, { method: 'POST' });
        toast(
          target.fulfillmentMode === 'PROXY6'
            ? `Đã gửi yêu cầu mua & giao tự động qua Proxy6.net cho đơn ${target.orderCode}!`
            : `Đã xác nhận giao Proxy cho đơn ${target.orderCode}! Worker order-delivery đang bàn giao nguyên tử.`,
          'success'
        );
      }
      setTarget(null);
      setForceManualModal(false);
      setProxyLines('');
      window.setTimeout(load, 700);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Giao proxy thất bại', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AdminShell
      title="Xác nhận giao Proxy"
      subtitle="Đơn Proxy6 tự động mua & giao ngay khi duyệt tiền; nếu ví Proxy6 thiếu số dư, đơn sẽ dừng tại đây để bạn nạp ví bấm Mua lại hoặc dán Proxy thật thủ công"
    >
      {error && <ErrorState message={error} onRetry={load} />}

      <div className="card">
        {loading ? (
          <div className="card-body">
            <Skeleton height={120} />
          </div>
        ) : orders.length === 0 ? (
          <EmptyState
            title="Không có đơn nào đang chờ giao Proxy"
            description="Đơn Proxy6 được tự động mua & giao 1 chạm ngay khi duyệt tiền. Đơn giao thủ công sẽ xuất hiện tại đây sau khi duyệt tiền."
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Mã đơn</th>
                  <th>Khách hàng</th>
                  <th>Quốc gia & Gói</th>
                  <th>Nguồn giao</th>
                  <th>Số lượng</th>
                  <th>Giá trị</th>
                  <th>Đã duyệt tiền lúc</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => {
                  const isManual = o.fulfillmentMode === 'MANUAL';
                  const isProxy6 = o.fulfillmentMode === 'PROXY6';
                  return (
                    <tr key={o.id}>
                      <td className="mono" style={{ fontWeight: 700 }}>{o.orderCode}</td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{o.customer.fullName}</div>
                        <div className="text-xs text-muted">{o.customer.email}</div>
                      </td>
                      <td>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <CountryFlag code={o.country} size={20} />
                          {o.country} · {o.protocol} · {o.proxyType}
                        </span>
                      </td>
                      <td>
                        {isProxy6 ? (
                          <span className="badge badge-cyan">
                            Proxy6 API (v{o.proxy6Version || 4})
                          </span>
                        ) : isManual ? (
                          <span className="badge badge-amber">Giao thủ công</span>
                        ) : (
                          <span className="badge badge-blue">Từ kho TXT</span>
                        )}
                        {o.fulfillmentError && (
                          <div className="text-xs" style={{ color: 'var(--brand-rose)', marginTop: 4, maxWidth: 240 }}>
                            Lỗi: {o.fulfillmentError}
                          </div>
                        )}
                      </td>
                      <td style={{ fontWeight: 700 }}>{o.quantity}</td>
                      <td style={{ fontWeight: 600 }}>{formatVnd(o.totalAmountVnd)}</td>
                      <td className="text-xs text-muted">{formatDateTime(o.paidAt)}</td>
                      <td>
                        <StatusBadge status={o.status} />
                      </td>
                      <td>
                        {o.status === 'PAID' ? (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                            <button
                              type="button"
                              className="btn btn-emerald btn-sm"
                              onClick={() => openDeliveryModal(o, false)}
                            >
                              {isManual ? (
                                <>
                                  <KeyRound size={14} /> Nhập Proxy thật &amp; Giao
                                </>
                              ) : isProxy6 ? (
                                <>
                                  <Truck size={14} /> Mua lại qua Proxy6
                                </>
                              ) : (
                                <>
                                  <Truck size={14} /> Xác nhận giao Proxy
                                </>
                              )}
                            </button>
                            {isProxy6 && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => openDeliveryModal(o, true)}
                              >
                                <KeyRound size={13} /> Giao tay
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="badge badge-cyan">
                            <CheckCircle2 size={13} /> Đang bàn giao...
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* INVENTORY / PROXY6 retry confirmation dialog */}
      <ConfirmDialog
        open={Boolean(target) && !isManualTarget}
        title={
          target?.fulfillmentMode === 'PROXY6'
            ? 'Mua tự động & giao đơn hàng qua Proxy6.net?'
            : 'Xác nhận giao Proxy cho khách hàng?'
        }
        description={
          target?.fulfillmentMode === 'PROXY6'
            ? `Hệ thống sẽ gọi API Proxy6.net mua ${target?.quantity ?? 0} proxy ${target?.country ?? ''} (v${target?.proxy6Version || 4}) với mã chống mua trùng descr=${target?.orderCode ?? ''} và giao thẳng vào tài khoản ${target?.customer.email ?? ''}.`
            : `Hệ thống sẽ bàn giao nguyên tử ${target?.quantity ?? 0} proxy ${target?.country ?? ''} từ kho giữ chỗ sang tài khoản ${target?.customer.email ?? ''} (đơn ${target?.orderCode ?? ''}). Thao tác này có idempotency key chống giao trùng.`
        }
        confirmLabel={
          target?.fulfillmentMode === 'PROXY6' ? 'Mua & Giao qua Proxy6' : 'Xác nhận giao Proxy'
        }
        variant="emerald"
        loading={submitting}
        onConfirm={() => void handleConfirmDelivery()}
        onCancel={() => setTarget(null)}
      />

      {/* MANUAL mode modal: Super Admin pastes or loads real proxy lines */}
      {target && isManualTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="manual-deliver-title">
          <div className="modal-panel" style={{ maxWidth: 660, width: '94vw' }}>
            <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <h3 id="manual-deliver-title" className="h3">
                Nhập Proxy thật &amp; Giao đơn {target.orderCode}
              </h3>
              <span className="badge badge-amber">Cần đúng {target.quantity} dòng</span>
            </div>
            <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div
                className="text-sm"
                style={{
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--bg-subtle)',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                  gap: 8
                }}
              >
                <div>
                  <div className="text-xs text-muted">Khách hàng</div>
                  <div style={{ fontWeight: 600 }}>{target.customer.email}</div>
                </div>
                <div>
                  <div className="text-xs text-muted">Gói đã mua</div>
                  <div style={{ fontWeight: 600 }}>
                    {target.country} · {target.protocol} · {target.proxyType}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted">Số lượng cần giao</div>
                  <div style={{ fontWeight: 700, color: 'var(--brand-emerald)' }}>
                    {target.quantity} proxy
                  </div>
                </div>
              </div>

              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <label className="label" style={{ margin: 0 }}>
                    Danh sách Proxy thật (<span className="mono">IP:PORT:USERNAME:PASSWORD</span>)
                  </label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".txt,text/plain"
                      style={{ display: 'none' }}
                      onChange={(e) => void handleLoadTxtFile(e)}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={submitting}
                    >
                      <FileUp size={14} /> Đọc từ file TXT
                    </button>
                  </div>
                </div>
                <textarea
                  className="input mono"
                  rows={Math.min(10, Math.max(4, target.quantity + 1))}
                  placeholder={`Mỗi dòng 1 proxy, ví dụ:\n45.12.34.56:8080:user01:pass01\n[2001:db8::1]:8080:user02:pass02`}
                  value={proxyLines}
                  onChange={(e) => setProxyLines(e.target.value)}
                  disabled={submitting}
                  style={{ width: '100%', fontFamily: 'var(--font-mono, monospace)', fontSize: 13 }}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6 }} className="text-xs">
                  <span className="text-muted">
                    Hỗ trợ IPv4 và IPv6. Credentials sẽ được mã hóa AES-256-GCM trước khi lưu.
                  </span>
                  <span
                    style={{
                      fontWeight: 700,
                      color:
                        nonEmptyLineCount === target.quantity
                          ? 'var(--brand-emerald)'
                          : 'var(--brand-amber)'
                    }}
                  >
                    Đã nhập: {nonEmptyLineCount} / {target.quantity} dòng
                  </span>
                </div>
              </div>

              <div className="grid grid-2" style={{ gap: 12 }}>
                <div className="field">
                  <label className="label">Giá vốn thực tế / proxy (VND, tùy chọn)</label>
                  <input
                    type="number"
                    min={0}
                    className="input"
                    value={costPriceVnd}
                    onChange={(e) => setCostPriceVnd(e.target.value)}
                    disabled={submitting}
                  />
                </div>
                <div className="field">
                  <label className="label">Ngày hết hạn (để trống = theo gói)</label>
                  <input
                    type="date"
                    className="input"
                    value={expiresAt}
                    onChange={(e) => setExpiresAt(e.target.value)}
                    disabled={submitting}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setTarget(null)}
                  disabled={submitting}
                >
                  Hủy
                </button>
                <button
                  type="button"
                  className="btn btn-emerald"
                  onClick={() => void handleConfirmDelivery()}
                  disabled={submitting || nonEmptyLineCount !== target.quantity}
                >
                  <Truck size={15} />
                  {submitting ? 'Đang mã hóa & giao...' : `Xác nhận giao ${target.quantity} Proxy thật`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </AdminShell>
  );
}
