import 'dotenv/config';
import { Country, PrismaClient, ProxyProtocol, ProxyType } from '@prisma/client';

const prisma = new PrismaClient();

const DEFAULT_PRODUCTS = [
  {
    country: Country.US,
    slug: 'us-http-datacenter-30d',
    name: 'Proxy Hoa Kỳ (US) — IPv4/IPv6 Riêng',
    protocol: ProxyProtocol.HTTP,
    proxyType: ProxyType.DATACENTER,
    durationDays: 30,
    costPriceVnd: 22000,
    salePriceVnd: 45000,
    manualStockCapacity: 100,
    description:
      'Proxy tĩnh Hoa Kỳ cấp từ kho riêng BuyProxy, băng thông không giới hạn, hỗ trợ xác thực Username/Password.',
    features: ['IP riêng không chia sẻ', 'Hỗ trợ HTTP/HTTPS', 'Cấp phát trực tiếp từ kho', 'Hỗ trợ kỹ thuật 24/7']
  },
  {
    country: Country.US,
    slug: 'us-socks5-isp-30d',
    name: 'Proxy Hoa Kỳ (US) — SOCKS5 ISP',
    protocol: ProxyProtocol.SOCKS5,
    proxyType: ProxyType.ISP,
    durationDays: 30,
    costPriceVnd: 38000,
    salePriceVnd: 75000,
    manualStockCapacity: 100,
    description:
      'Proxy SOCKS5 ISP Hoa Kỳ độ tin cậy cao, phù hợp ứng dụng doanh nghiệp và kiểm thử đa phiên.',
    features: ['Giao thức SOCKS5 gốc', 'Dải IP ISP sạch', 'Tốc độ cao, ổn định', 'Xuất file TXT một chạm']
  },
  {
    country: Country.CA,
    slug: 'ca-http-datacenter-30d',
    name: 'Proxy Canada (CA) — IPv4/IPv6 Riêng',
    protocol: ProxyProtocol.HTTP,
    proxyType: ProxyType.DATACENTER,
    durationDays: 30,
    costPriceVnd: 25000,
    salePriceVnd: 49000,
    manualStockCapacity: 100,
    description:
      'Proxy tĩnh Canada sạch, ổn định, tối ưu cho tác vụ nghiên cứu thị trường Bắc Mỹ và kiểm thử hệ thống.',
    features: ['Hạ tầng Toronto & Montreal', 'IP riêng cố định', 'Xác thực an toàn', 'Quản lý tập trung']
  },
  {
    country: Country.JP,
    slug: 'jp-http-datacenter-30d',
    name: 'Proxy Nhật Bản (JP) — Tốc Độ Cao',
    protocol: ProxyProtocol.HTTP,
    proxyType: ProxyType.DATACENTER,
    durationDays: 30,
    costPriceVnd: 28000,
    salePriceVnd: 55000,
    manualStockCapacity: 100,
    description:
      'Proxy tĩnh Tokyo/Osaka kết nối độ trễ thấp từ Việt Nam, phù hợp vận hành dịch vụ khu vực Đông Á.',
    features: ['Cáp biển trực tiếp từ VN', 'IP Nhật Bản sạch', 'Hỗ trợ HTTP/HTTPS', 'Băng thông ổn định']
  },
  {
    country: Country.SG,
    slug: 'sg-http-datacenter-30d',
    name: 'Proxy Singapore (SG) — Ping Thấp Nhất',
    protocol: ProxyProtocol.HTTP,
    proxyType: ProxyType.DATACENTER,
    durationDays: 30,
    costPriceVnd: 24000,
    salePriceVnd: 48000,
    manualStockCapacity: 100,
    description:
      'Proxy trung tâm dữ liệu Singapore với độ trễ thấp nhất từ Việt Nam, tối ưu cho API và giám sát thời gian thực.',
    features: ['Độ trễ thấp khu vực SEA', 'IP riêng 100%', 'Uptime ổn định', 'Tải TXT tức thì sau khi giao']
  },
  {
    country: Country.MX,
    slug: 'mx-http-datacenter-30d',
    name: 'Proxy Mexico (MX) — IP Tĩnh Khu Vực LATAM',
    protocol: ProxyProtocol.HTTP,
    proxyType: ProxyType.DATACENTER,
    durationDays: 30,
    costPriceVnd: 30000,
    salePriceVnd: 59000,
    manualStockCapacity: 100,
    description:
      'Proxy Mexico riêng biệt từ kho BuyProxy, phục vụ kiểm thử thị trường Mỹ Latinh và đa dạng hóa khu vực IP.',
    features: ['IP Mexico City & Queretaro', 'IP riêng không dùng chung', 'Bảo mật thông tin đăng nhập', 'Hỗ trợ xuất TXT']
  }
];

async function main() {
  for (const product of DEFAULT_PRODUCTS) {
    await prisma.product.upsert({
      where: { slug: product.slug },
      update: {},
      create: product
    });
  }
  await prisma.product.updateMany({
    where: { manualStockCapacity: 0 },
    data: { manualStockCapacity: 100 }
  });

  // Ensure singleton PaymentConfig exists (unconfigured by default until real bank & QR provided)
  await prisma.paymentConfig.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      bankName: process.env.BANK_NAME || '',
      bankAccountNumber: process.env.BANK_ACCOUNT_NUMBER || '',
      bankAccountHolder: process.env.BANK_ACCOUNT_HOLDER || '',
      paymentQrImage: process.env.PAYMENT_QR_IMAGE || '/images/payment-qr.png',
      paymentInstructions:
        process.env.PAYMENT_INSTRUCTIONS ||
        'Chuyển khoản đúng số tiền và nội dung chuyển khoản duy nhất. Sau khi chuyển khoản, bấm "Tôi đã chuyển khoản".',
      reservationTtlMinutes: Number.parseInt(process.env.RESERVATION_TTL_MINUTES || '30', 10)
    }
  });

  // Register SUPER_ADMIN_BOOTSTRAP_EMAIL if configured on the server
  const bootstrapEmail = (process.env.SUPER_ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase();
  if (bootstrapEmail) {
    await prisma.superAdminBootstrap.upsert({
      where: { email: bootstrapEmail },
      update: {},
      create: { email: bootstrapEmail }
    });
    console.log(`[seed] Registered server-side Super Admin bootstrap email: ${bootstrapEmail}`);
  }

  console.log(`[seed] Seeded ${DEFAULT_PRODUCTS.length} default proxy products across US, CA, JP, SG, MX.`);
}

main()
  .catch((err) => {
    console.error('[seed] Error:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
