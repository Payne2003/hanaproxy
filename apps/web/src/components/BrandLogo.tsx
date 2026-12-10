import React from 'react';

export function BrandLogo({
  compact = false,
  inverse = false
}: {
  compact?: boolean;
  inverse?: boolean;
}) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
      <svg width="32" height="32" viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <rect width="64" height="64" rx="16" fill="#0B1324" />
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M19 16H34.5C41.2 16 45.5 19.6 45.5 25C45.5 28.4 43.6 30.8 40.6 31.8C44.4 32.8 46.8 35.8 46.8 39.8C46.8 45.2 42.3 48 35.2 48H19V16ZM27 22.5V29H33.5C36 29 37.5 27.8 37.5 25.8C37.5 23.7 36 22.5 33.5 22.5H27ZM27 35V41.5H34.2C37 41.5 38.6 40.3 38.6 38.2C38.6 36.2 37 35 34.2 35H27Z"
          fill="#2563EB"
        />
        <circle cx="48" cy="18" r="4.5" fill="#06B6D4" />
        <circle cx="16" cy="48" r="3.8" fill="#10B981" />
      </svg>
      {!compact && (
        <span
          style={{
            fontWeight: 800,
            fontSize: '1.12rem',
            letterSpacing: '-0.025em',
            color: inverse ? '#ffffff' : 'var(--text-primary)'
          }}
        >
          Buy<span style={{ color: 'var(--brand-blue)' }}>Proxy</span>
        </span>
      )}
    </span>
  );
}

export function CountryFlag({ code, size = 24 }: { code: string; size?: number }) {
  const upper = code.toUpperCase();
  const h = Math.round((size * 2) / 3);

  if (upper === 'US') {
    return (
      <svg width={size} height={h} viewBox="0 0 36 24" aria-label="Hoa Kỳ" style={{ borderRadius: 3, flexShrink: 0, boxShadow: '0 0 0 1px rgba(15,23,42,0.12)' }}>
        <rect width="36" height="24" fill="#B22234" />
        <path d="M0 3.7h36M0 7.4h36M0 11.1h36M0 14.8h36M0 18.5h36M0 22.2h36" stroke="#FFFFFF" strokeWidth="1.85" />
        <rect width="15" height="13" fill="#3C3B6E" />
        <g fill="#FFFFFF">
          <circle cx="3" cy="3" r="0.9" /><circle cx="6.5" cy="3" r="0.9" /><circle cx="10" cy="3" r="0.9" /><circle cx="13" cy="3" r="0.9" />
          <circle cx="4.8" cy="6" r="0.9" /><circle cx="8.3" cy="6" r="0.9" /><circle cx="11.8" cy="6" r="0.9" />
          <circle cx="3" cy="9.2" r="0.9" /><circle cx="6.5" cy="9.2" r="0.9" /><circle cx="10" cy="9.2" r="0.9" /><circle cx="13" cy="9.2" r="0.9" />
        </g>
      </svg>
    );
  }

  if (upper === 'CA') {
    return (
      <svg width={size} height={h} viewBox="0 0 36 24" aria-label="Canada" style={{ borderRadius: 3, flexShrink: 0, boxShadow: '0 0 0 1px rgba(15,23,42,0.12)' }}>
        <rect width="36" height="24" fill="#FFFFFF" />
        <rect width="9" height="24" fill="#D80621" />
        <rect x="27" width="9" height="24" fill="#D80621" />
        <path d="M18 5.2L19.6 9.5L22.5 8.5L21.1 12.2L23.2 13.6L19.5 14.3L19.9 16.2H18.5V19H17.5V16.2H16.1L16.5 14.3L12.8 13.6L14.9 12.2L13.5 8.5L16.4 9.5L18 5.2Z" fill="#D80621" />
      </svg>
    );
  }

  if (upper === 'JP') {
    return (
      <svg width={size} height={h} viewBox="0 0 36 24" aria-label="Nhật Bản" style={{ borderRadius: 3, flexShrink: 0, boxShadow: '0 0 0 1px rgba(15,23,42,0.12)' }}>
        <rect width="36" height="24" fill="#FFFFFF" />
        <circle cx="18" cy="12" r="6.2" fill="#BC002D" />
      </svg>
    );
  }

  if (upper === 'SG') {
    return (
      <svg width={size} height={h} viewBox="0 0 36 24" aria-label="Singapore" style={{ borderRadius: 3, flexShrink: 0, boxShadow: '0 0 0 1px rgba(15,23,42,0.12)' }}>
        <rect width="36" height="12" fill="#EF3340" />
        <rect y="12" width="36" height="12" fill="#FFFFFF" />
        <circle cx="9.2" cy="6.2" r="3.9" fill="#FFFFFF" />
        <circle cx="10.8" cy="6.2" r="3.4" fill="#EF3340" />
        <g fill="#FFFFFF">
          <circle cx="13.8" cy="4.4" r="0.7" />
          <circle cx="15.8" cy="5.8" r="0.7" />
          <circle cx="15.1" cy="8.1" r="0.7" />
          <circle cx="12.5" cy="8.1" r="0.7" />
          <circle cx="11.8" cy="5.8" r="0.7" />
        </g>
      </svg>
    );
  }

  if (upper === 'MX') {
    return (
      <svg width={size} height={h} viewBox="0 0 36 24" aria-label="Mexico" style={{ borderRadius: 3, flexShrink: 0, boxShadow: '0 0 0 1px rgba(15,23,42,0.12)' }}>
        <rect width="12" height="24" fill="#006847" />
        <rect x="12" width="12" height="24" fill="#FFFFFF" />
        <rect x="24" width="12" height="24" fill="#CE1126" />
        <circle cx="18" cy="12" r="3" fill="#8C5A2B" />
      </svg>
    );
  }

  // Universal fallback for any ISO2 country enabled from Proxy6 (DE, GB, FR, KR, VN, AU, NL, BR, ...)
  const flagEmoji =
    /^[A-Z]{2}$/.test(upper)
      ? String.fromCodePoint(0x1f1e6 + upper.charCodeAt(0) - 65, 0x1f1e6 + upper.charCodeAt(1) - 65)
      : '🌐';

  return (
    <span
      aria-label={upper}
      title={upper}
      style={{
        width: size,
        height: h,
        borderRadius: 3,
        flexShrink: 0,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: Math.max(10, Math.round(h * 0.72)),
        fontWeight: 700,
        lineHeight: 1,
        background: 'var(--bg-subtle)',
        color: 'var(--text-primary)',
        boxShadow: '0 0 0 1px rgba(148,163,184,0.28)'
      }}
    >
      {flagEmoji}
    </span>
  );
}
