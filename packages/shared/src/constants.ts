export const COUNTRY_CODES = ['US', 'CA', 'JP', 'SG', 'MX'] as const;
export type CountryCode = (typeof COUNTRY_CODES)[number];

export interface CountryMetadata {
  code: CountryCode;
  slug: string;
  nameVi: string;
  nameEn: string;
  region: string;
  cityHubs: string[];
  latencyLabel: string;
  descriptionVi: string;
  useCasesVi: string[];
}

export const COUNTRIES: Record<CountryCode, CountryMetadata> = {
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

export function isValidCountryCode(value: string): value is CountryCode {
  return (COUNTRY_CODES as readonly string[]).includes(value.toUpperCase());
}

export function formatVnd(amount: number): string {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0
  }).format(amount);
}
