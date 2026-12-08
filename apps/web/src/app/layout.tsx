import type { Metadata } from 'next';
import { Be_Vietnam_Pro, JetBrains_Mono } from 'next/font/google';
import { Providers } from '@/components/Providers';
import '@/styles/globals.css';

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-sans',
  display: 'swap'
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-mono',
  display: 'swap'
});

export const metadata: Metadata = {
  title: {
    default: 'HanaProxy — Hạ Tầng Proxy Tĩnh Doanh Nghiệp (US · CA · JP · SG · MX)',
    template: '%s | HanaProxy'
  },
  description:
    'Website cung cấp proxy tĩnh từ kho vận hành riêng HanaProxy tại Hoa Kỳ, Canada, Nhật Bản, Singapore và Mexico. Đăng nhập Google an toàn, thanh toán QR ngân hàng minh bạch và cấp phát nguyên tử.'
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi" className={`${beVietnamPro.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
