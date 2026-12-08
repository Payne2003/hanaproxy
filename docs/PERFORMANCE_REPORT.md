# HanaProxy — Báo Cáo Hiệu Năng (k6 Benchmark Thực Tế)

## 1. Môi trường kiểm thử thực tế

- **Máy chủ thử nghiệm**: Remote Linux VM (Ubuntu 24.04), **2 vCPU**, **7.8 GiB RAM**.
- **Stack chạy trong Docker Compose**:
  - `postgres:16-alpine`
  - `redis:7-alpine`
  - `hanaproxy-api` (1 replica NestJS + Fastify, Node.js 22)
  - `hanaproxy-worker` (1 replica BullMQ 7 queues)
  - `hanaproxy-web` (Next.js 15 standalone)
  - `nginx:1.27-alpine`
- **Công cụ benchmark**: `grafana/k6:latest` chạy trong cùng máy 2 vCPU (chia sẻ trực tiếp CPU với API container), kiểm thử theo kịch bản `k6/load-test.js` (`/api/public/catalog`, `/api/public/countries/{us,ca,jp,sg,mx}`, `/api/health`) — không gửi giao dịch thật.

## 2. Kết quả đo thực tế (Trước & Sau tối ưu L1 Single-Flight Cache)

### Trước tối ưu (Redis cache trực tiếp, không L1 single-flight)

| Mức tải | Tổng requests (30s) | Thông lượng (req/s) | Tỷ lệ lỗi | Avg | Median | P95 |
|---|---:|---:|---:|---:|---:|---:|
| 100 VUs | 28,116 | 935.8 | 0.00% | 16.45 ms | 4.02 ms | 75.55 ms |
| 300 VUs | 66,273 | 2,196.0 | 0.00% | 37.96 ms | 24.57 ms | 110.40 ms |
| 500 VUs | 74,643 | 2,474.0 | 0.00% | 86.48 ms | 67.57 ms | 227.75 ms |
| 1,000 VUs | 82,401 | 2,733.2 | 0.00% | 211.16 ms | 161.73 ms | 555.66 ms |
| 1,500 VUs (Spike) | 72,108 | 2,390.0 | 0.00% | 430.67 ms | 303.96 ms | 1,200.00 ms |

### Sau tối ưu (L1 in-memory 2s + Single-Flight Promise Coalescing + Redis 10s cho dữ liệu công khai không PII)

| Mức tải | Tổng requests (30s) | Thông lượng (req/s) | Tỷ lệ lỗi | Avg | Median | P90 | P95 | Đánh giá mục tiêu P95 ≤ 300 ms |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| **100 VUs** | 33,906 | 1,124.7 | **0.00%** | 2.43 ms | 1.24 ms | 5.29 ms | **8.30 ms** | ĐẠT |
| **300 VUs** | 84,345 | 2,796.1 | **0.00%** | 16.02 ms | 9.79 ms | 38.57 ms | **51.00 ms** | ĐẠT |
| **500 VUs** | 106,293 | 3,526.8 | **0.00%** | 41.35 ms | 33.13 ms | 88.37 ms | **115.72 ms** | ĐẠT |
| **1,000 VUs** | 121,299 | 4,024.0 | **0.00%** | 120.77 ms | 92.57 ms | 267.74 ms | **362.14 ms** | 0% lỗi; cần ≥2 API replicas trên VPS ≥4 vCPU để P95 < 300 ms |
| **1,500 VUs (Spike)** | 120,864 | 4,004.0 | **0.00%** | 217.25 ms | 164.48 ms | 510.91 ms | **686.56 ms** | Chịu tải spike ổn định, 0% lỗi |

## 3. Kiểm thử đồng thời cấp phát kho (Write Path Concurrency)

- Kịch bản: `apps/api/src/__tests__/integration/atomic-inventory.spec.ts`
- Kho Hoa Kỳ có **10 proxy**, **100 khách hàng đặt mua đồng thời** (`Promise.allSettled`).
- Kết quả thực tế:
  - Thành công: **đúng 10 đơn hàng** (100% đúng tồn kho).
  - Bị từ chối an toàn (`409 INSUFFICIENT_INVENTORY`): **đúng 90 yêu cầu**.
  - Tồn kho còn lại: **0** (không âm, không bán trùng).
  - Thời gian hoàn tất 100 giao dịch song song: **469 ms** trên PostgreSQL 16 (`FOR UPDATE SKIP LOCKED`).
  - Xác nhận idempotency key trùng trả lại cùng đơn hàng; hết hạn giữ chỗ giải phóng proxy về `AVAILABLE`.

## 4. Tối ưu Frontend (Next.js 15 Standalone)

- **First Load JS**: ~115–119 kB trên toàn bộ 37 trang (shared chunks 103 kB).
- **Không dùng thư viện CSS nặng / không lạm dụng animation**: Vanilla CSS với custom properties, hỗ trợ `prefers-reduced-motion`.
- **Inline SVG** cho logo, favicon và quốc kỳ 5 nước (0 yêu cầu mạng thừa, CLS = 0).

## 5. Khuyến nghị triển khai Production cho 1.000 concurrent users

1. Triển khai VPS tối thiểu **4 vCPU / 8 GB RAM** với **2 container `api`** phía sau Nginx upstream (`keepalive 64`).
2. Chạy k6 từ máy tách biệt (tránh chia sẻ CPU với API server) để xác nhận lại P95 < 200 ms ở 1.000 VUs trên môi trường staging thật trước khi mở production.
