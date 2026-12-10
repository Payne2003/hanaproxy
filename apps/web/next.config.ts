import type { NextConfig } from 'next';

const isCloudflareStaticExport = process.env.CF_STATIC_EXPORT === 'true';
const internalApiUrl = (
  process.env.INTERNAL_API_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  'http://127.0.0.1:4000'
).replace(/\/$/, '');

const nextConfig: NextConfig = isCloudflareStaticExport
  ? {
      output: 'export',
      transpilePackages: ['@hanaproxy/shared'],
      poweredByHeader: false,
      images: {
        unoptimized: true
      }
    }
  : {
      output: 'standalone',
      transpilePackages: ['@hanaproxy/shared'],
      poweredByHeader: false,
      async rewrites() {
        return [
          {
            source: '/api/:path*',
            destination: `${internalApiUrl}/api/:path*`
          }
        ];
      },
      async headers() {
        return [
          {
            source: '/(customer|admin)/:path*',
            headers: [
              { key: 'Cache-Control', value: 'no-store, private' },
              { key: 'X-Frame-Options', value: 'DENY' },
              { key: 'X-Content-Type-Options', value: 'nosniff' },
              { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }
            ]
          },
          {
            source: '/:path*',
            headers: [
              { key: 'X-Frame-Options', value: 'DENY' },
              { key: 'X-Content-Type-Options', value: 'nosniff' },
              { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }
            ]
          }
        ];
      }
    };

export default nextConfig;
