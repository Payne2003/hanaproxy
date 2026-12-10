export const COUNTRY_CODES = ['US', 'CA', 'JP', 'SG', 'MX'] as const;
export type CoreCountryCode = (typeof COUNTRY_CODES)[number];
export type CountryCode = string;

export const PROXY6_VERSIONS = [4, 3, 6] as const;
export type Proxy6Version = (typeof PROXY6_VERSIONS)[number];

export const PROXY6_VERSION_LABELS: Record<number, { short: string; labelVi: string }> = {
  4: { short: 'IPv4 Riêng', labelVi: 'IPv4 Riêng (Dedicated)' },
  3: { short: 'IPv4 Shared', labelVi: 'IPv4 Dùng chung (Shared)' },
  6: { short: 'IPv6', labelVi: 'IPv6 Riêng (/64)' }
};

export interface CountryMetadata {
  code: string;
  slug: string;
  nameVi: string;
  nameEn: string;
  region: string;
  cityHubs: string[];
  latencyLabel: string;
  descriptionVi: string;
  useCasesVi: string[];
}

export const COUNTRIES: Record<string, CountryMetadata> = {
  US: {
    code: 'US',
    slug: 'us',
    nameVi: 'Hoa Kỳ',
    nameEn: 'United States',
    region: 'Bắc Mỹ',
    cityHubs: ['Virginia', 'New York', 'Dallas', 'Los Angeles'],
    latencyLabel: 'Hạ tầng Tier-1 Bắc Mỹ',
    descriptionVi:
      'IP Hoa Kỳ sạch, băng thông cao, tương thích HTTP/HTTPS và SOCKS5 cho tác vụ tự động hóa, nghiên cứu thị trường và quản trị hệ thống.',
    useCasesVi: [
      'Kiểm thử hiển thị quảng cáo & SEO khu vực US',
      'Thu thập dữ liệu công khai & theo dõi giá thương mại điện tử',
      'Quản trị tài khoản và vận hành hệ thống doanh nghiệp'
    ]
  },
  CA: {
    code: 'CA',
    slug: 'ca',
    nameVi: 'Canada',
    nameEn: 'Canada',
    region: 'Bắc Mỹ',
    cityHubs: ['Toronto', 'Montreal', 'Vancouver'],
    latencyLabel: 'Kết nối ổn định Bắc Mỹ',
    descriptionVi:
      'Kho IP Canada độ tin cậy cao, tỷ lệ sạch vượt trội, phù hợp xác minh dữ liệu khu vực Bắc Mỹ và vận hành nhiều phiên đồng thời.',
    useCasesVi: [
      'Nghiên cứu thị trường & bản địa hóa Canada',
      'Kiểm thử ứng dụng đa vùng Bắc Mỹ',
      'Vận hành dịch vụ yêu cầu IP tĩnh riêng biệt'
    ]
  },
  JP: {
    code: 'JP',
    slug: 'jp',
    nameVi: 'Nhật Bản',
    nameEn: 'Japan',
    region: 'Châu Á - Thái Bình Dương',
    cityHubs: ['Tokyo', 'Osaka'],
    latencyLabel: 'Độ trễ thấp từ Việt Nam',
    descriptionVi:
      'Proxy Nhật Bản kết nối cáp biển trực tiếp tốc độ cao từ Việt Nam, tối ưu cho truy cập nền tảng thương mại điện tử và dịch vụ khu vực Đông Á.',
    useCasesVi: [
      'Truy cập dịch vụ và kiểm thử nội dung tại Nhật Bản',
      'Theo dõi tồn kho & giá trên sàn TMĐT khu vực APAC',
      'Đường truyền ổn định với độ trễ thấp từ Việt Nam'
    ]
  },
  SG: {
    code: 'SG',
    slug: 'sg',
    nameVi: 'Singapore',
    nameEn: 'Singapore',
    region: 'Đông Nam Á',
    cityHubs: ['Singapore'],
    latencyLabel: 'Ping tối ưu Đông Nam Á',
    descriptionVi:
      'Trung tâm mạng Singapore với tốc độ phản hồi nhanh nhất cho người dùng Việt Nam, phù hợp tác vụ thời gian thực và API doanh nghiệp.',
    useCasesVi: [
      'Độ trễ thấp nhất từ Việt Nam đến trung tâm dữ liệu APAC',
      'Giám sát uptime, kiểm thử API & tích hợp hệ thống',
      'Vận hành thương mại điện tử Đông Nam Á'
    ]
  },
  MX: {
    code: 'MX',
    slug: 'mx',
    nameVi: 'Mexico',
    nameEn: 'Mexico',
    region: 'Mỹ Latinh',
    cityHubs: ['Mexico City', 'Queretaro', 'Monterrey'],
    latencyLabel: 'Kết nối đa tuyến LATAM',
    descriptionVi:
      'Kho IP Mexico riêng biệt, sạch và ổn định, đáp ứng nhu cầu mở rộng kiểm thử thị trường Mỹ Latinh và Bắc Mỹ.',
    useCasesVi: [
      'Khảo sát thị trường & định giá khu vực Mỹ Latinh',
      'Kiểm thử giao diện tiếng Tây Ban Nha & khu vực LATAM',
      'Đa dạng hóa dải IP cho hệ thống kiểm thử tự động'
    ]
  }
};

export const COUNTRY_LIST: CountryMetadata[] = COUNTRY_CODES.map((c) => COUNTRIES[c]);

const regionNamesVi =
  typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['vi'], { type: 'region' })
    : null;
const regionNamesEn =
  typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['en'], { type: 'region' })
    : null;

export function getCountryMetadata(code: string): CountryMetadata {
  const upper = code.trim().toUpperCase();
  if (COUNTRIES[upper]) {
    return COUNTRIES[upper];
  }
  let nameVi = upper;
  let nameEn = upper;
  try {
    nameVi = regionNamesVi?.of(upper) || upper;
    nameEn = regionNamesEn?.of(upper) || upper;
  } catch {
    // keep ISO2 fallback
  }
  return {
    code: upper,
    slug: upper.toLowerCase(),
    nameVi,
    nameEn,
    region: 'Quốc tế',
    cityHubs: [nameEn],
    latencyLabel: 'Hạ tầng Datacenter Quốc tế',
    descriptionVi: `Proxy tĩnh ${nameVi} (${upper}) tốc độ cao, hỗ trợ HTTP/HTTPS và SOCKS5 với xác thực Username/Password riêng biệt.`,
    useCasesVi: [
      `Truy cập và kiểm thử dịch vụ bản địa tại ${nameVi}`,
      'Quản trị tài khoản và tự động hóa trình duyệt an toàn',
      'Đường truyền ổn định, xuất danh sách TXT một chạm'
    ]
  };
}

export function countryCodeToFlagEmoji(code: string): string {
  const upper = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return '🌐';
  return String.fromCodePoint(
    0x1f1e6 + upper.charCodeAt(0) - 65,
    0x1f1e6 + upper.charCodeAt(1) - 65
  );
}

export const PROXY_PROTOCOLS = ['HTTP', 'HTTPS', 'SOCKS5'] as const;
export type ProxyProtocol = (typeof PROXY_PROTOCOLS)[number];

export const PROXY_TYPES = ['DATACENTER', 'ISP', 'RESIDENTIAL', 'MOBILE'] as const;
export type ProxyType = (typeof PROXY_TYPES)[number];

export const PROXY_STATUSES = ['AVAILABLE', 'RESERVED', 'DELIVERED', 'EXPIRED', 'DISABLED'] as const;
export type ProxyStatus = (typeof PROXY_STATUSES)[number];

export const ORDER_STATUSES = [
  'PENDING_PAYMENT',
  'PAYMENT_REPORTED',
  'PAID',
  'DELIVERING',
  'COMPLETED',
  'CANCELLED',
  'EXPIRED'
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const USER_ROLES = ['CUSTOMER', 'SUPER_ADMIN'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const QUEUE_NAMES = {
  INVENTORY_IMPORT: 'inventory-import',
  INVENTORY_RESERVATION: 'inventory-reservation',
  ORDER_DELIVERY: 'order-delivery',
  RESERVATION_EXPIRATION: 'reservation-expiration',
  REPORT_EXPORT: 'report-export',
  NOTIFICATION: 'notification',
  FAILED_JOBS: 'failed-jobs'
} as const;

export const ALL_QUEUE_NAMES = Object.values(QUEUE_NAMES);

export function isValidCountryCode(value: string): boolean {
  return /^[A-Z]{2}$/.test(value.trim().toUpperCase());
}

export function formatVnd(amount: number): string {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0
  }).format(amount);
}
