# Hướng Dẫn Triển Khai HanaProxy Trên Railway + Supabase

Kiến trúc chuẩn cho **Railway + Supabase**:
- **Supabase**: PostgreSQL Database + Private Storage Bucket (`hanaproxy-private`, lưu file TXT nhập kho, ảnh QR ngân hàng, ảnh chứng từ chuyển khoản & file export CSV — chia sẻ an toàn giữa `api` và `worker`).
- **Railway**: Chạy 4 service trong cùng 1 Project:
  1. `redis` (Railway Redis template)
  2. `api` (Dockerfile: `apps/api/Dockerfile`)
  3. `worker` (Dockerfile: `apps/api/Dockerfile`, Start Command: `node dist/worker.js`)
  4. `web` (Dockerfile: `apps/web/Dockerfile`, gắn domain public + HTTPS miễn phí)

---

## Bước 1 — Tạo Dự án Supabase (Database + Private Storage)

1. Vào https://supabase.com → **New Project** → đặt tên `hanaproxy`, chọn Region **Singapore (`ap-southeast-1`)** (ping thấp nhất về Việt Nam), đặt mật khẩu DB mạnh.
2. **Lấy `DATABASE_URL`**:
   - Vào **Connect** (nút trên thanh trên cùng) → chọn tab **ORMs / Prisma** hoặc **Session pooler** (cổng `5432`, dạng `postgresql://postgres.<ref>:<password>@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`).
   - Session pooler hỗ trợ IPv4 + cả `prisma db push` lẫn giao dịch khóa dòng `FOR UPDATE SKIP LOCKED`.
3. **Tạo Private Storage Bucket** (để `api` và `worker` dùng chung file TXT & chứng từ):
   - Menu trái → **Storage** → **New bucket**.
   - Name: `hanaproxy-private`
   - **Public bucket**: **TẮT (OFF — Private hoàn toàn!)** → bấm **Save**.
4. **Lấy `SUPABASE_URL` và `SUPABASE_SERVICE_ROLE_KEY`**:
   - Menu trái → **Project Settings** → **API** (hoặc **API Keys**):
     - **Project URL** (`https://xxxx.supabase.co`) → dùng cho `SUPABASE_URL`
     - **service_role secret key** → dùng cho `SUPABASE_SERVICE_ROLE_KEY` *(chỉ đặt ở backend `api` & `worker`, tuyệt đối không đặt ở frontend `web`)*.

---

## Bước 2 — Tạo Project trên Railway & Thêm Redis

1. Vào https://railway.app → đăng nhập bằng GitHub → **New Project**.
2. Bấm **+ Create** → **Database** → **Add Redis** (Railway tự tạo biến `REDIS_URL`).

---

## Bước 3 — Deploy Service `api` trên Railway

1. Trong cùng Railway Project, bấm **+ Create** → **GitHub Repo** → chọn `Payne2003/hanaproxy`.
2. Đổi tên service thành `api`.
3. Vào tab **Settings**:
   - **Dockerfile Path**: `apps/api/Dockerfile`
   - **Healthcheck Path**: `/api/health`
4. Vào tab **Variables** → dán các biến sau (nhớ sinh mới `SESSION_SECRET`, `ENCRYPTION_KEY` và reset `GOOGLE_CLIENT_SECRET` cho production):

```env
APP_NAME=HanaProxy
APP_ENV=production
PORT=4000
HOST=0.0.0.0
COOKIE_SECURE=true

APP_URL=https://<domain-web-cua-ban>
API_URL=https://<domain-web-cua-ban>

DATABASE_URL=<Session_Pooler_URL_cua_Supabase>
REDIS_URL=${{Redis.REDIS_URL}}

SESSION_SECRET=<64_ky_tu_hex_moi>
ENCRYPTION_KEY=<64_ky_tu_hex_moi>

GOOGLE_CLIENT_ID=<Google_Client_ID>
GOOGLE_CLIENT_SECRET=<Google_Client_Secret_moi>
GOOGLE_REDIRECT_URI=https://<domain-web-cua-ban>/api/auth/google/callback

SUPER_ADMIN_BOOTSTRAP_EMAIL=trantuan120803@gmail.com

SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service_role_key>
SUPABASE_STORAGE_BUCKET=hanaproxy-private

BANK_NAME=MB Bank
BANK_ACCOUNT_NUMBER=0395757650
BANK_ACCOUNT_HOLDER=TRAN QUOC TUAN
PAYMENT_INSTRUCTIONS=Chuyen khoan dung so tien va noi dung chuyen khoan duy nhat. Sau khi chuyen khoan bam "Toi da chuyen khoan".
RESERVATION_TTL_MINUTES=30
```

---

## Bước 4 — Deploy Service `worker` trên Railway

1. Bấm **+ Create** → **GitHub Repo** → chọn lại `Payne2003/hanaproxy`.
2. Đổi tên service thành `worker`.
3. Vào tab **Settings**:
   - **Dockerfile Path**: `apps/api/Dockerfile`
   - **Custom Start Command**: `node dist/worker.js`
4. Vào tab **Variables** → dán các biến tối thiểu giống `api`:

```env
APP_NAME=HanaProxy
APP_ENV=production
DATABASE_URL=<Session_Pooler_URL_cua_Supabase>
REDIS_URL=${{Redis.REDIS_URL}}
SESSION_SECRET=<giong_api>
ENCRYPTION_KEY=<giong_api>
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service_role_key>
SUPABASE_STORAGE_BUCKET=hanaproxy-private
```

---

## Bước 5 — Deploy Service `web` (Next.js) trên Railway

1. Bấm **+ Create** → **GitHub Repo** → chọn `Payne2003/hanaproxy`.
2. Đổi tên service thành `web`.
3. Vào tab **Settings**:
   - **Dockerfile Path**: `apps/web/Dockerfile`
   - Vào mục **Networking → Public Networking** → bấm **Generate Domain** (hoặc gắn Custom Domain của bạn).
4. Vào tab **Variables**:

```env
INTERNAL_API_URL=http://${{api.RAILWAY_PRIVATE_DOMAIN}}:4000
NEXT_PUBLIC_APP_URL=https://<domain-web-vua-tao>
NEXT_PUBLIC_API_URL=https://<domain-web-vua-tao>
```

5. Quay lại **Service `api` → Variables** cập nhật đúng `APP_URL`, `API_URL`, `GOOGLE_REDIRECT_URI` theo domain public của `web` vừa tạo.
6. Vào **Google Cloud Console → Clients** → thêm vào **Authorized JavaScript origins**: `https://<domain-web>` và **Authorized redirect URIs**: `https://<domain-web>/api/auth/google/callback` → chuyển OAuth App sang **Publish app** khi mở bán cho khách.

---

## Bước 6 — Khởi tạo bảng trên Supabase & Bootstrap Super Admin (chạy 1 lần)

Chạy trên máy tính của bạn (hoặc bằng Railway CLI `railway run --service api ...`):

```powershell
# Thay DATABASE_URL bằng Session Pooler URL của Supabase rồi chạy trong thư mục hanaproxy:
$env:DATABASE_URL="postgresql://postgres.<ref>:<pass>@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres"
pnpm --filter @hanaproxy/api db:push
pnpm --filter @hanaproxy/api db:seed
pnpm --filter @hanaproxy/api bootstrap:admin -- --email=trantuan120803@gmail.com
```

*(Hoặc nếu dùng Railway CLI: `railway run --service api ./node_modules/.bin/prisma db push`, tiếp theo `tsx prisma/seed.ts` và `node dist/scripts/bootstrap-admin.js --email=trantuan120803@gmail.com`).*

---

## Bước 7 — Đăng nhập & Upload ảnh QR thật lên Supabase Storage

1. Mở `https://<domain-web>/login` → đăng nhập Google bằng `trantuan120803@gmail.com` → thiết lập **TOTP MFA**.
2. Vào **`/admin/settings`** → upload ảnh QR MB Bank thật (ảnh được lưu thẳng vào bucket riêng tư `hanaproxy-private` trên Supabase, không mất khi Railway redeploy).
3. Vào **`/admin/import`** → nhập kho proxy thật theo 5 quốc gia `US`, `CA`, `JP`, `SG`, `MX` → sẵn sàng bán!

> **Lưu ý DNS**: Nếu gắn tên miền riêng qua Cloudflare, **tuyệt đối không sửa các bản ghi `MX`, `SPF`, `DKIM`, `Email Routing`** của `xaykenhyoutube.vn` và đặt Cloudflare Cache Rule bypass cho `/api/*`, `/customer/*`, `/admin/*`, `/login`.
