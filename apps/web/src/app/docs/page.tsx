import React from 'react';
import { PublicShell } from '@/components/PublicShell';

export const metadata = {
  title: 'Tài liệu kỹ thuật'
};

export default function DocsPage() {
  return (
    <PublicShell>
      <div className="container" style={{ paddingTop: 48, maxWidth: 960 }}>
        <h1 className="h1" style={{ fontSize: 'clamp(1.8rem, 3vw, 2.4rem)' }}>
          Tài Liệu Kỹ Thuật HanaProxy
        </h1>
        <p className="text-muted" style={{ marginTop: 10 }}>
          Hướng dẫn cấu hình và kết nối proxy HTTP/HTTPS, SOCKS5, định dạng IPv4 & IPv6 từ kho HanaProxy.
        </p>

        <div style={{ display: 'grid', gap: 20, marginTop: 32 }}>
          <section className="card card-body">
            <h2 className="h3" style={{ marginBottom: 10 }}>
              1. Định dạng bàn giao chuẩn TXT
            </h2>
            <p className="text-sm text-muted">
              Mỗi proxy được cấp trong mục <strong>Proxy của tôi</strong> có thể tải về dưới dạng file <code className="mono">.txt</code> theo chuẩn:
            </p>
            <pre
              className="mono text-sm"
              style={{
                padding: 16,
                borderRadius: 10,
                background: 'var(--bg-subtle)',
                overflowX: 'auto'
              }}
            >{`# IPv4
198.51.100.25:8080:hp_user_01:StrongPass123!

# IPv6 (đặt trong dấu ngoặc vuông)
[2001:db8:85a3::8a2e:370:7334]:1080:hp_user_02:StrongPass456!`}</pre>
          </section>

          <section className="card card-body">
            <h2 className="h3" style={{ marginBottom: 10 }}>
              2. Kiểm tra kết nối bằng cURL
            </h2>
            <pre
              className="mono text-sm"
              style={{
                padding: 16,
                borderRadius: 10,
                background: 'var(--bg-subtle)',
                overflowX: 'auto'
              }}
            >{`# HTTP / HTTPS Proxy
curl -x "http://USERNAME:PASSWORD@HOST:PORT" https://api.ipify.org?format=json

# SOCKS5 Proxy (phân giải DNS qua proxy)
curl --socks5-hostname "USERNAME:PASSWORD@HOST:PORT" https://api.ipify.org?format=json`}</pre>
          </section>

          <section className="card card-body">
            <h2 className="h3" style={{ marginBottom: 10 }}>
              3. Tích hợp với Python (requests) & Node.js
            </h2>
            <pre
              className="mono text-sm"
              style={{
                padding: 16,
                borderRadius: 10,
                background: 'var(--bg-subtle)',
                overflowX: 'auto'
              }}
            >{`import requests

proxy = "http://USERNAME:PASSWORD@HOST:PORT"
resp = requests.get(
    "https://httpbin.org/ip",
    proxies={"http": proxy, "https": proxy},
    timeout=15,
)
print(resp.json())`}</pre>
          </section>

          <section className="card card-body">
            <h2 className="h3" style={{ marginBottom: 10 }}>
              4. Quy trình thanh toán QR cố định & nhận Proxy
            </h2>
            <ol className="text-sm text-muted" style={{ display: 'grid', gap: 8, paddingLeft: 20 }}>
              <li>Chọn quốc gia (US, CA, JP, SG, MX), loại proxy và số lượng tại <strong>Mua Proxy</strong>.</li>
              <li>Hệ thống khóa giữ chỗ đúng số lượng proxy trong kho theo thời hạn giữ chỗ của đơn hàng.</li>
              <li>Quét mã QR ngân hàng cố định của HanaProxy, nhập đúng số tiền và nội dung chuyển khoản duy nhất hiển thị trên màn hình.</li>
              <li>Bấm <strong>Tôi đã chuyển khoản</strong> (kèm mã giao dịch hoặc ảnh biên lai nếu có).</li>
              <li>Sau khi Super Admin kiểm tra tiền thực tế và bấm xác nhận giao, proxy xuất hiện ngay trong <strong>Proxy của tôi</strong>.</li>
            </ol>
          </section>
        </div>
      </div>
    </PublicShell>
  );
}
