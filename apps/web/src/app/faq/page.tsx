'use client';

import React, { useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { PublicShell } from '@/components/PublicShell';

const FAQ_ITEMS = [
  {
    q: 'HanaProxy cung cấp proxy từ nguồn nào?',
    a: 'Toàn bộ proxy được cung cấp trực tiếp từ kho quản trị riêng của HanaProxy, được kiểm duyệt và nhập kho bởi đội ngũ quản trị trước khi mở bán. Chúng tôi không mua lại tự động qua API trung gian không rõ nguồn gốc.'
  },
  {
    q: 'Tại sao sau khi bấm "Tôi đã chuyển khoản" tôi chưa nhận proxy ngay?',
    a: 'HanaProxy sử dụng mã QR ngân hàng tĩnh và quy trình đối soát thủ công để đảm bảo chính xác 100%. Sau khi bạn bấm "Tôi đã chuyển khoản", đơn hàng chuyển sang trạng thái Chờ xác nhận tiền. Ngay khi quản trị viên kiểm tra tiền thực tế trong tài khoản ngân hàng và xác nhận giao, proxy sẽ được cấp vào tài khoản của bạn.'
  },
  {
    q: 'Trong lúc tôi chuyển khoản, người khác có mua mất proxy của tôi không?',
    a: 'Không. Ngay khi bạn tạo đơn hàng, hệ thống sử dụng giao dịch khóa mức dòng trên PostgreSQL để giữ chỗ độc quyền số lượng proxy đó cho riêng đơn hàng của bạn trong thời gian giữ chỗ.'
  },
  {
    q: 'Tôi có cần tạo mật khẩu mới khi đăng ký tài khoản không?',
    a: 'Không cần. HanaProxy sử dụng đăng nhập chính thức bằng Google OAuth 2.0 / OpenID Connect với phạm vi tối thiểu (openid, email, profile). Chúng tôi không bao giờ thu thập mật khẩu Google của bạn.'
  },
  {
    q: 'HanaProxy hỗ trợ những quốc gia và giao thức nào?',
    a: 'Hiện tại HanaProxy vận hành 5 kho quốc gia: Hoa Kỳ (US), Canada (CA), Nhật Bản (JP), Singapore (SG) và Mexico (MX), hỗ trợ HTTP, HTTPS và SOCKS5 (IPv4 và IPv6).'
  },
  {
    q: 'Thông tin đăng nhập proxy của tôi được bảo vệ như thế nào?',
    a: 'Username và password proxy được mã hóa AES-256-GCM tại cơ sở dữ liệu, chỉ giải mã khi chính chủ sở hữu yêu cầu hiển thị hoặc tải file TXT, đồng thời đặt header no-store để không bao giờ lưu đệm trên CDN.'
  }
];

export default function FaqPage() {
  const [query, setQuery] = useState('');
  const [openIdx, setOpenIdx] = useState<number | null>(0);

  const filtered = FAQ_ITEMS.filter(
    (item) =>
      item.q.toLowerCase().includes(query.toLowerCase()) ||
      item.a.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <PublicShell>
      <div className="container" style={{ paddingTop: 48, maxWidth: 860 }}>
        <h1 className="h1" style={{ fontSize: 'clamp(1.8rem, 3vw, 2.4rem)' }}>
          Câu Hỏi Thường Gặp (FAQ)
        </h1>
        <p className="text-muted" style={{ marginTop: 8 }}>
          Giải đáp chi tiết về quy trình đặt mua, thanh toán QR cố định, nhận proxy và bảo mật.
        </p>

        <div style={{ position: 'relative', marginTop: 24, marginBottom: 24 }}>
          <Search
            size={18}
            color="var(--text-muted)"
            style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)' }}
          />
          <input
            type="search"
            className="input"
            style={{ paddingLeft: 42 }}
            placeholder="Tìm kiếm câu hỏi..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div style={{ display: 'grid', gap: 12 }}>
          {filtered.map((item, idx) => {
            const open = openIdx === idx;
            return (
              <div key={item.q} className="card">
                <button
                  type="button"
                  onClick={() => setOpenIdx(open ? null : idx)}
                  style={{
                    width: '100%',
                    padding: '18px 20px',
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--text-primary)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 14,
                    cursor: 'pointer',
                    textAlign: 'left',
                    fontWeight: 700,
                    fontSize: '0.98rem',
                    fontFamily: 'inherit'
                  }}
                  aria-expanded={open}
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    size={18}
                    style={{
                      flexShrink: 0,
                      transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
                      transition: 'transform 160ms ease'
                    }}
                  />
                </button>
                {open && (
                  <div
                    className="text-muted text-sm"
                    style={{
                      padding: '0 20px 18px',
                      borderTop: '1px solid var(--border-subtle)',
                      paddingTop: 14
                    }}
                  >
                    {item.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </PublicShell>
  );
}
