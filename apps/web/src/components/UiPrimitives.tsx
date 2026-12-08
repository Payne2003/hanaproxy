'use client';

import React, { useEffect } from 'react';
import { Check, Copy, Moon, Sun, AlertCircle, Inbox } from 'lucide-react';
import { useTheme, useToast } from './Providers';

export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  return (
    <button
      type="button"
      onClick={toggleTheme}
      className="btn btn-ghost btn-sm"
      aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
      title={theme === 'dark' ? 'Chế độ sáng' : 'Chế độ tối'}
      style={{ padding: 8 }}
    >
      {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}

export function CopyButton({
  value,
  label = 'Sao chép',
  size = 'sm'
}: {
  value: string;
  label?: string;
  size?: 'sm' | 'md';
}) {
  const { toast } = useToast();
  const [copied, setCopied] = React.useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast('Đã sao chép vào bộ nhớ tạm', 'success');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast('Không thể sao chép tự động, vui lòng sao chép thủ công', 'error');
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`btn btn-secondary ${size === 'sm' ? 'btn-sm' : ''}`}
    >
      {copied ? <Check size={14} color="var(--brand-emerald)" /> : <Copy size={14} />}
      <span>{copied ? 'Đã chép' : label}</span>
    </button>
  );
}

const STATUS_MAP: Record<string, { label: string; cls: string }> = {
  PENDING_PAYMENT: { label: 'Chờ thanh toán', cls: 'badge-amber' },
  PAYMENT_REPORTED: { label: 'Chờ xác nhận tiền', cls: 'badge-blue' },
  PAID: { label: 'Đã xác nhận tiền', cls: 'badge-cyan' },
  DELIVERING: { label: 'Đang giao proxy', cls: 'badge-cyan' },
  COMPLETED: { label: 'Hoàn thành', cls: 'badge-emerald' },
  CANCELLED: { label: 'Đã hủy', cls: 'badge-neutral' },
  EXPIRED: { label: 'Hết hạn', cls: 'badge-rose' },
  AVAILABLE: { label: 'Sẵn sàng', cls: 'badge-emerald' },
  RESERVED: { label: 'Đang giữ chỗ', cls: 'badge-amber' },
  DELIVERED: { label: 'Đang sử dụng', cls: 'badge-blue' },
  DISABLED: { label: 'Tạm khóa', cls: 'badge-neutral' },
  REPORTED: { label: 'Chờ duyệt', cls: 'badge-blue' },
  CONFIRMED: { label: 'Đã xác nhận', cls: 'badge-emerald' },
  REJECTED: { label: 'Từ chối', cls: 'badge-rose' },
  PENDING: { label: 'Đang chờ', cls: 'badge-amber' },
  PROCESSING: { label: 'Đang xử lý', cls: 'badge-cyan' },
  FAILED: { label: 'Lỗi', cls: 'badge-rose' },
  ACTIVE: { label: 'Hoạt động', cls: 'badge-emerald' },
  SUSPENDED: { label: 'Tạm khóa', cls: 'badge-rose' },
  OPEN: { label: 'Mới mở', cls: 'badge-blue' },
  IN_PROGRESS: { label: 'Đang xử lý', cls: 'badge-amber' },
  RESOLVED: { label: 'Đã giải quyết', cls: 'badge-emerald' },
  CLOSED: { label: 'Đã đóng', cls: 'badge-neutral' }
};

export function StatusBadge({ status }: { status: string }) {
  const item = STATUS_MAP[status] ?? { label: status, cls: 'badge-neutral' };
  return <span className={`badge ${item.cls}`}>{item.label}</span>;
}

export function Skeleton({ height = 20, width = '100%' }: { height?: number; width?: string | number }) {
  return <div className="skeleton" style={{ height, width }} aria-hidden="true" />;
}

export function EmptyState({
  title,
  description,
  action
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div
      style={{
        padding: '44px 24px',
        textAlign: 'center',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 10
      }}
    >
      <div
        style={{
          width: 48,
          height: 48,
          borderRadius: 12,
          background: 'var(--bg-subtle)',
          display: 'grid',
          placeItems: 'center',
          color: 'var(--text-muted)'
        }}
      >
        <Inbox size={24} />
      </div>
      <div className="h3">{title}</div>
      <p className="text-muted text-sm" style={{ margin: 0, maxWidth: 420 }}>
        {description}
      </p>
      {action && <div style={{ marginTop: 8 }}>{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="alert alert-danger" role="alert">
      <AlertCircle size={20} color="var(--brand-rose)" style={{ flexShrink: 0, marginTop: 2 }} />
      <div style={{ flex: 1 }}>
        <div style={{ fontWeight: 700, marginBottom: 4 }}>Không thể tải dữ liệu</div>
        <div className="text-sm">{message}</div>
        {onRetry && (
          <button type="button" onClick={onRetry} className="btn btn-secondary btn-sm" style={{ marginTop: 10 }}>
            Thử lại
          </button>
        )}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Xác nhận',
  cancelLabel = 'Hủy',
  variant = 'primary',
  loading = false,
  onConfirm,
  onCancel,
  children
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'primary' | 'emerald' | 'danger';
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, loading, onCancel]);

  if (!open) return null;

  const btnClass =
    variant === 'danger' ? 'btn-danger' : variant === 'emerald' ? 'btn-emerald' : 'btn-primary';

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
      <div className="modal-panel">
        <div className="card-header">
          <h3 id="confirm-title" className="h3">
            {title}
          </h3>
        </div>
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <p className="text-muted text-sm" style={{ margin: 0 }}>
            {description}
          </p>
          {children}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
            <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={loading}>
              {cancelLabel}
            </button>
            <button type="button" className={`btn ${btnClass}`} onClick={onConfirm} disabled={loading}>
              {loading ? 'Đang xử lý...' : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
