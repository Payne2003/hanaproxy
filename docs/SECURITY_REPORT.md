# HanaProxy — Báo Cáo Bảo Mật (Security Report)

## 1. Kiến trúc bảo mật đã triển khai

| Hạng mục | Triển khai thực tế trong mã nguồn |
|---|---|
| **Google OAuth 2.0 / OIDC** | `apps/api/src/auth/google-oidc.service.ts` — PKCE (`S256`), single-use `state` (Redis TTL 10p), `nonce`, kiểm tra chữ ký RSA qua JWKS (`jose`), kiểm tra `iss`, `aud`, `exp`, `email_verified === true`, dùng `sub` làm khóa định danh ổn định. Scope tối thiểu: `openid email profile`. |
| **Super Admin & MFA** | Không thể tự đăng ký hoặc nâng role từ frontend. Bootstrap qua CLI phía máy chủ (`pnpm bootstrap:admin`) hoặc biến `SUPER_ADMIN_BOOTSTRAP_EMAIL`. Bắt buộc xác thực **TOTP MFA (RFC 6238)** (`AdminMfaGuard`) để vào `/api/admin/*` và yêu cầu xác thực lại step-up MFA (`x-mfa-code`) khi sửa tài khoản ngân hàng hoặc thay ảnh QR. |
| **Phân quyền Server-side (RBAC)** | Toàn bộ API khách hàng và quản trị kiểm tra `AuthGuard` + `RolesGuard(SUPER_ADMIN)` + `AdminMfaGuard` ở backend. Không phụ thuộc route guard phía frontend. |
| **Chống CSRF** | `CsrfGuard` kiểm tra double-submit token `X-CSRF-Token` bằng `crypto.timingSafeEqual` trên mọi phương thức thay đổi trạng thái (`POST`, `PUT`, `PATCH`, `DELETE`), kết hợp cookie `SameSite=Lax`. |
| **Cookie phiên an toàn** | Cookie `hp_session` đặt `HttpOnly`, `SameSite=Lax`, `Secure` (production HTTPS). Database chỉ lưu SHA-256 HMAC hash (`tokenHash`), hỗ trợ liệt kê và thu hồi từng phiên hoặc toàn bộ phiên khác. |
| **Mã hóa Credential** | `apps/api/src/common/crypto.service.ts` — Mã hóa **AES-256-GCM** (`v1:<iv>:<tag>:<ciphertext>`) cho toàn bộ `username`, `password` proxy và `mfaSecret`. Mật khẩu proxy ẩn mặc định trên giao diện, chỉ giải mã theo yêu cầu của chính chủ sở hữu. |
| **Chống IDOR** | Mọi truy vấn đơn hàng, biên lai thanh toán, phiếu hỗ trợ và proxy đều ràng buộc trực tiếp `customerId === auth.user.id` / `ownerId === auth.user.id` tại lớp service. |
| **Lưu trữ file an toàn** | File TXT nhập kho và ảnh chứng từ lưu ngoài thư mục public (`PRIVATE_STORAGE_DIR`), kiểm tra null-byte, giới hạn dung lượng, kiểm tra magic bytes (PNG/JPG/WebP) và chặn path traversal (`resolveSafePath`). |
| **Audit Logs** | `AuditService` ghi nhận mọi sự kiện nhạy cảm (đăng nhập, MFA, xác nhận tiền, giao proxy, nhập kho, đổi thông tin ngân hàng/QR) và tự động che mọi trường `password`, `secret`, `token`. |
| **Không cache PII / Credential** | Cả API, Next.js headers và Nginx config gắn `Cache-Control: no-store, private` trên `/api/*`, `/customer/*`, `/admin/*`, `/login` để Cloudflare CDN không bao giờ cache dữ liệu cá nhân hay credential proxy. |
| **Sao lưu mã hóa** | `scripts/backup-db.sh` sao lưu PostgreSQL nén gzip và mã hóa AES-256-CBC với PBKDF2 (200.000 iterations). |
| **Secret Scanning** | `scripts/secret-scan.sh` xác minh không tồn tại `PROXY6_API_KEY`, `PAYOS_API_KEY`, private key, Google client secret hay file proxy `.txt` thật trong repository. |

## 2. Kết quả kiểm thử bảo mật tự động (`pnpm test:security` & `pnpm secret-scan`)

Tất cả **7/7 security test cases** trong `apps/api/src/__tests__/security/security.spec.ts` và **secret scan** đều **PASS**:

1. `rejects unauthenticated access to customer and admin endpoints` → HTTP **401** ✅
2. `prevents CUSTOMER from accessing /api/admin/* (server-side RBAC)` → HTTP **403** ✅
3. `blocks SUPER_ADMIN without TOTP MFA verification, then allows after MFA setup & verify` → HTTP **403** trước MFA, **200** sau MFA ✅
4. `enforces CSRF token on state-changing POST requests` → HTTP **403** khi thiếu `X-CSRF-Token` ✅
5. `enforces step-up MFA re-auth when changing bank/QR settings and records audit log` → HTTP **403** khi thiếu TOTP, **200** khi có TOTP hợp lệ ✅
6. `prevents IDOR: Customer B cannot access Customer A support ticket or proxies` → HTTP **404**, header `Cache-Control: no-store, private` ✅
7. `verifies Google OIDC ID token signature, iss, aud, nonce, and email_verified using real JWKS` → xác minh RSA JWKS thật, từ chối sai `nonce` và `email_verified: false` ✅
8. `bash scripts/secret-scan.sh` → **PASS** ✅
