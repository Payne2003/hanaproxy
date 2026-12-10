# HanaProxy — Enterprise Proxy Inventory & Manual QR Fulfillment Platform

Nền tảng thương mại điện tử bán proxy tĩnh từ kho quản trị riêng của **HanaProxy** cho 5 quốc gia (**US · CA · JP · SG · MX**).

## Mô hình vận hành

```text
ADMIN UPLOAD TXT
        |
PROXY INVENTORY (PostgreSQL + AES-256-GCM)
        |
CUSTOMER GOOGLE LOGIN (OAuth 2.0 / OIDC + PKCE)
        |
CUSTOMER ORDER (PostgreSQL FOR UPDATE SKIP LOCKED)
        |
STATIC BANK QR PAYMENT
        |
MANUAL ADMIN CONFIRMATION (Payment -> Delivery)
        |
PROXY DELIVERY QUEUE (BullMQ order-delivery)
        |
CUSTOMER RECEIVES PROXY (Masked Password + TXT Export)
```

## Điểm nổi bật kiến trúc

- **Không kết nối bên thứ ba ngoài Google OAuth**: Không tích hợp Proxy6, không gọi API nhà cung cấp proxy, không tích hợp payOS, không tích hợp cổng thanh toán hay API ngân hàng.
- **3 khu vực tách biệt**:
  - **Public Website**: `/`, `/pricing`, `/proxy/{us,ca,jp,sg,mx}`, `/docs`, `/faq`, `/contact`, `/terms`, `/privacy`, `/refund-policy`, `/acceptable-use`, `/login`
  - **Customer Portal**: `/customer/{dashboard,buy,proxies,orders,payments,support,profile,security}`
  - **Admin Portal**: `/admin/{dashboard,products,inventory,import,import-history,orders,payments,delivery,customers,revenue,support,queue,settings,audit-logs,security}`
- **Bảo mật cấp doanh nghiệp**:
  - Google OAuth 2.0 / OpenID Connect với PKCE (`S256`), `state`, `nonce`, kiểm tra chữ ký JWKS, `iss`, `aud`, `exp`, `email_verified`, sử dụng `sub` làm định danh ổn định, scope tối thiểu (`openid email profile`).
  - Super Admin bootstrap từ phía máy chủ (`pnpm bootstrap:admin`), bắt buộc **TOTP MFA** khi vào Admin Portal và xác thực lại (step-up MFA) khi đổi thông tin ngân hàng / ảnh QR.
  - Mã hóa **AES-256-GCM** cho toàn bộ proxy credentials và TOTP secrets.
  - Kiểm tra RBAC, CSRF, IDOR, Rate Limiting ở backend; `Cache-Control: no-store, private` trên mọi route cá nhân/credential.
- **Cấp phát nguyên tử (Atomic Inventory Allocation)**:
  - PostgreSQL transaction + `FOR UPDATE SKIP LOCKED` + Idempotency Key + Transactional Outbox + 7 BullMQ queues (`inventory-import`, `inventory-reservation`, `order-delivery`, `reservation-expiration`, `report-export`, `notification`, `failed-jobs`).

## Cài đặt nhanh (Local & Docker)

```bash
cp .env.example .env
# Điền GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET, ENCRYPTION_KEY, SUPER_ADMIN_BOOTSTRAP_EMAIL

# Chạy toàn bộ hệ thống bằng Docker Compose
docker compose up -d --build

# Khởi tạo schema & seed sản phẩm 5 quốc gia
docker compose exec api npx prisma db push
docker compose exec api node -e "console.log('Run seed via pnpm db:seed in dev or prisma migrate')"

# Bootstrap Super Admin phía máy chủ
pnpm bootstrap:admin -- --email=admin@yourdomain.com
```

Xem chi tiết hướng dẫn vận hành tại [docs/OPERATIONS_GUIDE.md](docs/OPERATIONS_GUIDE.md) và hướng dẫn triển khai **100% miễn phí trên Cloudflare + Supabase** tại [docs/CLOUDFLARE_SUPABASE_GUIDE.md](docs/CLOUDFLARE_SUPABASE_GUIDE.md).
