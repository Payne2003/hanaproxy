import React from 'react';
import { PublicShell } from '@/components/PublicShell';

export const metadata = { title: 'Điều khoản sử dụng' };

export default function TermsPage() {
  return (
    <PublicShell>
      <div className="container" style={{ paddingTop: 48, maxWidth: 860 }}>
        <h1 className="h2">Điều Khoản Sử Dụng Dịch Vụ (Terms of Service)</h1>
        <div className="card card-body" style={{ marginTop: 24, display: 'grid', gap: 16 }}>
          <section>
            <h2 className="h3">1. Phạm vi dịch vụ</h2>
            <p className="text-sm text-muted">
              HanaProxy cung cấp dịch vụ cho thuê tài nguyên proxy tĩnh từ kho vận hành riêng tại 5 quốc gia (US, CA, JP, SG, MX). Người dùng phải tuân thủ pháp luật hiện hành và Quy định sử dụng hợp lệ (Acceptable Use Policy).
            </p>
          </section>
          <section>
            <h2 className="h3">2. Tài khoản & Xác thực</h2>
            <p className="text-sm text-muted">
              Khách hàng đăng nhập qua Google OAuth 2.0 / OIDC chính thức. Khách hàng chịu trách nhiệm bảo mật phiên đăng nhập và toàn bộ thông tin proxy được cấp phát vào tài khoản.
            </p>
          </section>
          <section>
            <h2 className="h3">3. Đặt hàng, Thanh toán & Bàn giao</h2>
            <p className="text-sm text-muted">
              Đơn hàng giữ chỗ proxy trong thời hạn quy định. Khách hàng chuyển khoản theo đúng thông tin hiển thị tại đơn hàng và bấm xác nhận. Proxy chỉ được bàn giao sau khi Super Admin xác nhận đã nhận đủ tiền thực tế.
            </p>
          </section>
          <section>
            <h2 className="h3">4. Đình chỉ dịch vụ</h2>
            <p className="text-sm text-muted">
              HanaProxy có quyền tạm khóa tài khoản hoặc thu hồi proxy nếu phát hiện hành vi vi phạm pháp luật, tấn công mạng, gian lận thanh toán hoặc lạm dụng hệ thống.
            </p>
          </section>
        </div>
      </div>
    </PublicShell>
  );
}
