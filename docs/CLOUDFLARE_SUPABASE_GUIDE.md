# Hướng dẫn Triển khai BuyProxy 100% trên Cloudflare + Supabase Free ($0/tháng)

Kiến trúc này loại bỏ hoàn toàn Railway, Docker 24/7 và Redis:
- **Cloudflare Workers Static Assets (`apps/web/out`)**: Phân phối toàn bộ 37 trang giao diện từ mạng CDN Edge toàn cầu của Cloudflare (không giới hạn băng thông miễn phí).
- **Cloudflare Edge Worker (`apps/edge-worker`)**: Xử lý toàn bộ API (`/api/*`), đăng nhập Google OIDC + PKCE, Super Admin TOTP MFA, mã hóa WebCrypto `AES-256-GCM` và mua & giao **Proxy6.net 1 chạm** (dung lượng nén chỉ `~50 KB` / giới hạn Free `3.072 KB`).
- **Cloudflare Cron Trigger (`*/2 * * * *`)**: Tự động chạy mỗi 2 phút để giải phóng đơn giữ chỗ quá 30 phút chưa thanh toán, đánh dấu proxy hết hạn và xử lý hàng đợi dự phòng.
- **Supabase Free (PostgreSQL + Private Storage)**: Lưu trữ cơ sở dữ liệu khóa giao dịch nguyên tử (`FOR UPDATE SKIP LOCKED`) và lưu trữ riêng tư ảnh QR ngân hàng, biên lai chuyển khoản, file TXT nhập kho (`hanaproxy-private`).

---

## Bước 1: Khởi tạo Bảng & Hàm Nguyên tử trên Supabase (Chỉ làm 1 lần — 15 giây)

1. Mở **Supabase Dashboard** → chọn project của bạn → bấm mục **SQL Editor** ở thanh bên trái → bấm **New query**.
2. Mở file [`supabase/migrations/0001_buyproxy_cloudflare.sql`](../supabase/migrations/0001_buyproxy_cloudflare.sql) trong repository này, copy **toàn bộ nội dung** và dán vào ô SQL Editor.
3. Bấm nút **Run** (hoặc `Ctrl + Enter`) → báo `Success. No rows returned` là hoàn tất (đã tạo đủ 18 bảng, bật khóa bảo mật RLS, tạo 5 gói mẫu và 13 hàm giao dịch nguyên tử).

---

## Bước 2: Kết nối GitHub với Cloudflare Workers & Pages

1. Đăng nhập **Cloudflare Dashboard** → menu trái chọn **Workers & Pages** → bấm **Create**.
2. Tại tab **Workers**, chọn **Import a repository** → chọn tài khoản GitHub và chọn repository **`hanaproxy`** (nhánh `main`).
3. Thông số Build trên màn hình cấu hình:
   - **Project name**: `buyproxy`
   - **Build command**: *(để trống hoặc nhập `pnpm run build:cloudflare` — file `wrangler.toml` đã khai báo sẵn)*
   - **Deploy command**: `npx wrangler deploy` *(mặc định của Cloudflare)*
4. Bấm **Save and Deploy** để Cloudflare tạo project lần đầu.

---

## Bước 3: Điền Biến Môi trường (Variables & Secrets) trên Cloudflare

Sau khi project `buyproxy` được tạo trên Cloudflare:
1. Vào project **`buyproxy`** → tab **Settings** → mục **Variables and Secrets** → bấm **Add** để thêm các biến sau (chọn kiểu **Secret** cho các khóa nhạy cảm):

| Tên biến | Loại khuyến nghị | Ý nghĩa |
| :--- | :--- | :--- |
| `SUPABASE_URL` | Text | URL dự án Supabase (`https://<project-ref>.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Secret** | Khóa `sb_secret_...` hoặc `service_role` của Supabase |
| `SESSION_SECRET` | **Secret** | Chuỗi ngẫu nhiên 64 ký tự hex ký phiên đăng nhập |
| `ENCRYPTION_KEY` | **Secret** | Chuỗi ngẫu nhiên 64 ký tự hex mã hóa `AES-256-GCM` |
| `GOOGLE_CLIENT_ID` | Text | OAuth 2.0 Client ID từ Google Cloud Console |
| `GOOGLE_CLIENT_SECRET` | **Secret** | OAuth 2.0 Client Secret từ Google Cloud Console |
| `SUPER_ADMIN_BOOTSTRAP_EMAIL` | Text | Gmail quản trị viên tối cao (tự động nhận quyền `SUPER_ADMIN`) |
| `BANK_NAME` | Text | Tên ngân hàng nhận chuyển khoản QR tĩnh |
| `BANK_ACCOUNT_NUMBER` | Text | Số tài khoản ngân hàng |
| `BANK_ACCOUNT_HOLDER` | Text | Tên chủ tài khoản |
| `PROXY6_API_KEY` | **Secret** *(Tùy chọn)* | API Key từ `https://proxy6.net/developers` (cũng có thể nhập trực tiếp trên giao diện `/admin/settings`) |
| `APP_URL` | Text *(Tùy chọn)* | Tên miền chính thức, ví dụ `https://buyproxy.tenmien.vn` (nếu để trống hệ thống tự nhận theo domain đang truy cập) |

2. Sau khi lưu biến môi trường, vào tab **Deployments** → bấm **Retry deployment** (hoặc push 1 commit mới) để áp dụng biến.

---

## Bước 4: Gắn Tên miền riêng có sẵn trên Cloudflare & Cập nhật Google Login

1. Trong project **`buyproxy`** trên Cloudflare → tab **Settings** → mục **Domains & Routes** → bấm **Add** → **Custom Domain**.
2. Nhập tên miền hoặc tên miền phụ bạn muốn bán hàng (ví dụ: `buyproxy.tenmien.com` hoặc `proxy.tenmien.com`) → bấm **Add domain**.
   - Cloudflare tự động trỏ DNS và cấp chứng chỉ HTTPS SSL chỉ trong ~30 giây (không ảnh hưởng tới các bản ghi Email `MX`, `SPF`, `DKIM` hiện có của tên miền gốc).
3. Mở **Google Cloud Console** → **APIs & Services** → **Credentials** → bấm vào **OAuth 2.0 Client ID** của bạn:
   - Mục **Authorized JavaScript origins**, thêm: `https://<ten-mien-cua-ban>`
   - Mục **Authorized redirect URIs**, thêm: `https://<ten-mien-cua-ban>/api/auth/google/callback`
   - Bấm **Save**.

---

## Bước 5: Đăng nhập Super Admin, Tải ảnh QR thật & Kết nối Proxy6.net

1. Mở `https://<ten-mien-cua-ban>/login` → bấm **Tiếp tục với Google** bằng Gmail Super Admin → quét mã cài đặt **Google Authenticator (MFA 6 số)**.
2. Vào **`/admin/settings`**:
   - Tải lên **Ảnh QR ngân hàng thật** của bạn (lưu bảo mật vào bucket riêng `hanaproxy-private` trên Supabase).
   - Dán **Proxy6 API Key** và bấm **Lưu & Kiểm tra kết nối Proxy6** để xem số dư ví thời gian thực.
3. Vào **`/admin/products`**:
   - Bật **Proxy6 Tự động**, chọn loại **IPv4 Riêng (`4`) / IPv4 Shared (`3`) / IPv6 (`6`)** và chọn bất kỳ quốc gia nào Proxy6 đang có hàng.
4. Khi khách đặt đơn và bấm *"Tôi đã chuyển khoản"*, bạn vào **`/admin/payments`** bấm **"Duyệt & Mua Proxy6 ngay"** — hệ thống tự động gọi Proxy6 mua và giao thẳng vào mục **Proxy của tôi** của khách hàng chỉ với 1 chạm!
