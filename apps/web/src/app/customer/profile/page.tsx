'use client';

import React from 'react';
import { CheckCircle2, Mail, ShieldCheck, Calendar } from 'lucide-react';
import { CustomerShell } from '@/components/CustomerShell';
import { useAuth } from '@/components/Providers';
import { StatusBadge } from '@/components/UiPrimitives';
import { formatDateTime } from '@/lib/api';

export default function CustomerProfilePage() {
  const { user } = useAuth();

  return (
    <CustomerShell title="Thông tin tài khoản" subtitle="Định danh Google OAuth 2.0 / OIDC đã xác minh">
      {user && (
        <div className="card card-body" style={{ maxWidth: 680, display: 'grid', gap: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <div
              style={{
                width: 60,
                height: 60,
                borderRadius: '50%',
                background: 'var(--brand-blue-soft)',
                color: 'var(--brand-blue)',
                display: 'grid',
                placeItems: 'center',
                fontWeight: 800,
                fontSize: '1.4rem',
                overflow: 'hidden'
              }}
            >
              {user.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={user.avatarUrl} alt={user.fullName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : (
                user.fullName.charAt(0).toUpperCase()
              )}
            </div>
            <div>
              <h2 className="h3">{user.fullName}</h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                <StatusBadge status={user.status} />
                <span className="badge badge-blue">{user.role}</span>
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gap: 14, paddingTop: 16, borderTop: '1px solid var(--border-subtle)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="text-sm text-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Mail size={15} /> Email Google
              </span>
              <span style={{ fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {user.email}
                {user.emailVerified && <CheckCircle2 size={15} color="var(--brand-emerald)" />}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="text-sm text-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <ShieldCheck size={15} /> Mã tài khoản nội bộ
              </span>
              <span className="mono text-sm">{user.id}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="text-sm text-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Calendar size={15} /> Ngày tạo tài khoản
              </span>
              <span className="text-sm">{formatDateTime(user.createdAt)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="text-sm text-muted">Đăng nhập gần nhất</span>
              <span className="text-sm">{formatDateTime(user.lastLoginAt)}</span>
            </div>
          </div>
        </div>
      )}
    </CustomerShell>
  );
}
