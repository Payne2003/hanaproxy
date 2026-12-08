import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend, Rate } from 'k6/metrics';

const readLatency = new Trend('read_api_duration', true);
const errorRate = new Rate('http_error_rate');

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:4000';
const TARGET_VUS = Number(__ENV.VUS || 100);
const HOLD_DURATION = __ENV.DURATION || '20s';

export const options = {
  scenarios: {
    load_test: {
      executor: 'ramping-vus',
      startVUs: Math.max(10, Math.floor(TARGET_VUS * 0.2)),
      stages: [
        { duration: '10s', target: TARGET_VUS },
        { duration: HOLD_DURATION, target: TARGET_VUS },
        { duration: '5s', target: 0 }
      ],
      gracefulRampDown: '5s'
    }
  },
  thresholds: {
    read_api_duration: ['p(95)<300'],
    http_error_rate: ['rate<0.01']
  }
};

const COUNTRIES = ['us', 'ca', 'jp', 'sg', 'mx'];

export default function () {
  const country = COUNTRIES[Math.floor(Math.random() * COUNTRIES.length)];

  const r1 = http.get(`${BASE_URL}/api/public/catalog`);
  readLatency.add(r1.timings.duration);
  const ok1 = check(r1, {
    'catalog status 200': (r) => r.status === 200
  });
  errorRate.add(!ok1);

  const r2 = http.get(`${BASE_URL}/api/public/countries/${country}`);
  readLatency.add(r2.timings.duration);
  const ok2 = check(r2, {
    'country status 200': (r) => r.status === 200
  });
  errorRate.add(!ok2);

  const r3 = http.get(`${BASE_URL}/api/health`);
  readLatency.add(r3.timings.duration);
  const ok3 = check(r3, {
    'health status 200': (r) => r.status === 200
  });
  errorRate.add(!ok3);

  sleep(0.2);
}
