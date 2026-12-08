# Hướng Dẫn Cấu Hình & Vận Hành HanaProxy

## 1. Cấu hình Google OAuth 2.0 / OpenID Connect

1. Truy cập **Google Cloud Console** → **APIs & Services** → **OAuth consent screen**.
2. Chọn **External** (hoặc Internal nếu dùng Google Workspace), điền tên ứng dụng `HanaProxy`.
3. Chỉ thêm 3 scope tối thiểu:
   - `openid`
   - `email`
   - `profile`
   *(Không yêu cầu quyền Gmail, YouTube hay Google Drive).*
4. Vào **Credentials** → **Create Credentials** → **OAuth client ID** → **Web application**.
5. Thêm Authorized redirect URIs:
   - Staging: `https://staging.yourdomain.com/api/auth/google/callback`
   - Production: `https://yourdomain.com/api/auth/google/callback`
6. Lưu `GOOGLE_CLIENT_ID` và `GOOGLE_CLIENT_SECRET` vào file `.env` trên máy chủ (hoặc Secret Manager). Tuyệt đối không đưa `GOOGLE_CLIENT_SECRET` lên frontend hoặc GitHub.

## 2. Khởi tạo Super Admin (Server-side Bootstrap)

Super Admin **không thể** tự đăng ký hay nâng quyền từ giao diện. Thực hiện trên máy chủ:

```bash
# Cách 1: Đặt biến môi trường trước khi chạy seed/server
SUPER_ADMIN_BOOTSTRAP_EMAIL=admin@yourdomain.com

# Cách 2: Chạy CLI bootstrap trực tiếp trên server
pnpm bootstrap:admin -- --email=admin@yourdomain.com
```

Sau khi đăng nhập bằng Google lần đầu, hệ thống tự động chuyển sang bước thiết lập **TOTP MFA** (Google Authenticator / 1Password / Authy).

## 3. Cấu hình & Thay thế Ảnh Mã QR Ngân Hàng

### Cách A — Đặt file cố định trong mã nguồn / volume
Đặt ảnh QR ngân hàng thật (PNG) tại:
```text
apps/web/public/images/payment-qr.png
```
Và cấu hình `BANK_NAME`, `BANK_ACCOUNT_NUMBER`, `BANK_ACCOUNT_HOLDER`, `PAYMENT_INSTRUCTIONS`.

### Cách B — Thay trực tiếp qua Admin Portal (Khuyến nghị)
1. Đăng nhập Super Admin (đã xác thực MFA) và vào `/admin/settings`.
2. Điền thông tin ngân hàng và chọn file ảnh QR thật (PNG/JPG/WebP).
3. Nhập mã **TOTP MFA 6 số** trong hộp thoại xác nhận thay đổi.
4. Hệ thống tự động lưu ảnh vào thư mục riêng tư, ghi **Audit Log**, và giữ nguyên snapshot thanh toán cho các đơn cũ đang chờ thanh toán.

> **Lưu ý**: Nếu chưa cấu hình ảnh QR thật và thông tin ngân hàng, checkout sản xuất sẽ tự động vô hiệu hóa và không bao giờ hiển thị mã QR giả.

## 4. Hướng dẫn Nhập kho Proxy bằng TXT

1. Chuẩn bị file `.txt` theo định dạng mỗi dòng:
   - IPv4: `IP:PORT:USERNAME:PASSWORD`
   - IPv6: `[2001:db8::1]:PORT:USERNAME:PASSWORD` (hoặc IPv6 không ngoặc vuông)
2. Vào `/admin/import`, chọn file TXT, chọn quốc gia (`US`, `CA`, `JP`, `SG`, `MX`), giao thức (`HTTP`, `HTTPS`, `SOCKS5`), loại proxy, giá vốn, giá bán và ngày hết hạn.
3. Bấm **Preview & kiểm tra lỗi/trùng** để xem trước dòng hợp lệ, dòng lỗi và dòng trùng lặp.
4. Bấm **Xác nhận nhập kho**. Worker BullMQ `inventory-import` sẽ đọc streaming, mã hóa AES-256-GCM và batch insert vào PostgreSQL.
5. Theo dõi lịch sử chi tiết tại `/admin/import-history`.

## 5. Hướng dẫn Xác nhận Thanh toán & Giao Proxy

1. Khách hàng đặt mua → hệ thống giữ chỗ proxy nguyên tử trong kho → khách chuyển khoản qua QR và bấm **"Tôi đã chuyển khoản"**. Đơn chuyển sang `PAYMENT_REPORTED`.
2. Super Admin vào `/admin/payments`, kiểm tra tiền thực tế trong tài khoản ngân hàng (đối chiếu số tiền & nội dung chuyển khoản duy nhất, xem ảnh biên lai nếu có).
3. Khi đã nhận đủ tiền, bấm **"Xác nhận thanh toán"** → đơn chuyển sang `PAID`.
4. Vào `/admin/delivery` và bấm **"Xác nhận giao Proxy"** → worker `order-delivery` cấp proxy nguyên tử (chống giao trùng khi bấm nhiều lần hoặc retry queue) → đơn chuyển sang `COMPLETED`.
5. Khách hàng mở `/customer/proxies` để xem (ẩn mật khẩu mặc định), sao chép từng dòng hoặc tải file `.txt`.

## 6. Triển khai VPS (Staging trước Production)

1. Chuẩn bị VPS Ubuntu 24.04 với Docker Engine & Docker Compose plugin.
2. Clone repository private `hanaproxy`, tạo `.env` từ `.env.example`, tạo khóa ngẫu nhiên:
   ```bash
   openssl rand -hex 32 # SESSION_SECRET
   openssl rand -hex 32 # ENCRYPTION_KEY
   ```
3. Chạy Staging trước:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.staging.yml up -d --build
   docker compose exec api npx prisma db push
   ```
4. Cấu hình HTTPS (Nginx + Certbot hoặc Cloudflare Full Strict SSL).
   - **Quan trọng**: Tuyệt đối không thay đổi bản ghi `MX`, `SPF`, `DKIM`, hoặc `Email Routing` của tên miền `xaykenhyoutube.vn`.
   - Cấu hình Cloudflare Cache Rules bypass hoàn toàn `/api/*`, `/customer/*`, `/admin/*`, `/login`.
5. Thiết lập sao lưu mã hóa hàng ngày:
   ```bash
   BACKUP_ENCRYPTION_KEY="..." DATABASE_URL="..." bash scripts/backup-db.sh
   ```
