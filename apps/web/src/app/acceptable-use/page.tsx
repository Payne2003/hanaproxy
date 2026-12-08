import React from 'react';
import { PublicShell } from '@/components/PublicShell';

export const metadata = { title: 'Quy định sử dụng hợp lệ' };

export default function AcceptableUsePage() {
  return (
    <PublicShell>
      <div className="container" style={{ paddingTop: 48, maxWidth: 860 }}>
        <h1 className="h2">Quy Định Sử Dụng Hợp Lệ (Acceptable Use Policy)</h1>
        <div className="card card-body" style={{ marginTop: 24, display: 'grid', gap: 16 }}>
          <section>
            <h2 className="h3">1. Hành vi bị nghiêm cấm</h2>
            <ul className="text-sm text-muted" style={{ display: 'grid', gap: 8, paddingLeft: 20 }}>
              <li>Tấn công từ chối dịch vụ (DDoS), quét lỗ hổng trái phép hoặc xâm nhập hệ thống bên thứ ba.</li>
              <li>Phát tán mã độc, thư rác (spam), lừa đảo trực tuyến (phishing) hoặc gian lận tài chính.</li>
              <li>Vi phạm quyền sở hữu trí tuệ hoặc pháp luật tại Việt Nam và quốc gia đặt máy chủ proxy.</li>
            </ul>
          </section>
          <section>
            <h2 className="h3">2. Quyền sử dụng hợp pháp</h2>
            <p className="text-sm text-muted">
              HanaProxy chỉ cung cấp các proxy mà chủ doanh nghiệp có quyền hợp pháp phân phối, phục vụ các mục đích hợp lệ như kiểm thử đa vùng, nghiên cứu thị trường công khai, giám sát hạ tầng và vận hành doanh nghiệp.
            </p>
          </section>
        </div>
      </div>
    </PublicShell>
  );
}
