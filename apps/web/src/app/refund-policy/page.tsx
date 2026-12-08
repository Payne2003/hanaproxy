import React from 'react';
import { PublicShell } from '@/components/PublicShell';

export const metadata = { title: 'Chính sách hoàn tiền' };

export default function RefundPolicyPage() {
  return (
    <PublicShell>
      <div className="container" style={{ paddingTop: 48, maxWidth: 860 }}>
        <h1 className="h2">Chính Sách Hoàn Tiền (Refund Policy)</h1>
        <div className="card card-body" style={{ marginTop: 24, display: 'grid', gap: 16 }}>
          <section>
            <h2 className="h3">1. Trước khi giao Proxy</h2>
            <p className="text-sm text-muted">
              Nếu khách hàng đã chuyển khoản nhưng đơn hàng chưa thể cấp proxy do lỗi kho hoặc chuyển nhầm số tiền, HanaProxy cam kết đối soát và hoàn tiền 100% về tài khoản nguồn trong vòng 24–48 giờ làm việc.
            </p>
          </section>
          <section>
            <h2 className="h3">2. Sau khi giao Proxy</h2>
            <p className="text-sm text-muted">
              Do đặc thù thông tin đăng nhập proxy đã được bàn giao độc quyền cho khách hàng, đơn hàng đã hoàn tất không hỗ trợ hoàn tiền trừ trường hợp proxy không thể kết nối trong 24 giờ đầu tiên do lỗi hạ tầng từ phía HanaProxy (ưu tiên đổi IP mới tương đương hoặc hoàn tiền theo tỷ lệ).
            </p>
          </section>
          <section>
            <h2 className="h3">3. Quy trình gửi yêu cầu</h2>
            <p className="text-sm text-muted">
              Vui lòng mở phiếu hỗ trợ tại mục <strong>Hỗ trợ</strong> trong Customer Portal kèm mã đơn hàng và chi tiết kỹ thuật để được xử lý nhanh nhất.
            </p>
          </section>
        </div>
      </div>
    </PublicShell>
  );
}
