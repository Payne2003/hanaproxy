import React from 'react';
import { PublicShell } from '@/components/PublicShell';

export const metadata = { title: 'Chính sách bảo mật' };

export default function PrivacyPage() {
  return (
    <PublicShell>
      <div className="container" style={{ paddingTop: 48, maxWidth: 860 }}>
        <h1 className="h2">Chính Sách Bảo Mật (Privacy Policy)</h1>
        <div className="card card-body" style={{ marginTop: 24, display: 'grid', gap: 16 }}>
          <section>
            <h2 className="h3">1. Dữ liệu thu thập tối thiểu</h2>
            <p className="text-sm text-muted">
              Khi bạn đăng nhập bằng Google, HanaProxy chỉ yêu cầu quyền tối thiểu (<code>openid</code>, <code>email</code>, <code>profile</code>) để lưu Google Subject ID, email đã xác minh, tên hiển thị và ảnh đại diện. Chúng tôi không thu thập mật khẩu Google và không truy cập Gmail, Drive hay YouTube.
            </p>
          </section>
          <section>
            <h2 className="h3">2. Bảo vệ thông tin Proxy & Chứng từ thanh toán</h2>
            <p className="text-sm text-muted">
              Thông tin đăng nhập proxy được mã hóa AES-256-GCM trong cơ sở dữ liệu. Chứng từ chuyển khoản được lưu tại thư mục riêng tư ngoài phạm vi công khai và chỉ hiển thị cho chủ đơn hàng cùng quản trị viên đã xác thực MFA.
            </p>
          </section>
          <section>
            <h2 className="h3">3. Kiểm soát phiên & Quyền riêng tư</h2>
            <p className="text-sm text-muted">
              Khách hàng có thể kiểm tra và thu hồi các phiên đăng nhập bất kỳ lúc nào tại mục <strong>Bảo mật</strong> trong Customer Portal. Mọi phản hồi chứa dữ liệu cá nhân đều gắn tiêu đề <code>Cache-Control: no-store, private</code>.
            </p>
          </section>
        </div>
      </div>
    </PublicShell>
  );
}
