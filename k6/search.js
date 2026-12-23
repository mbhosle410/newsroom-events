/**
 * Load test for the search service: GET /search with common queries.
 *   docker run --rm -i --network host grafana/k6 run - < k6/search.js
 */
import http from 'k6/http';
import { check } from 'k6';

const BASE = __ENV.SEARCH_URL || 'http://localhost:3200';
const QUERIES = ['monsoon', 'rain mumbai', 'drill', '"heavy rain"', 'story -two', 'flood'];

export const options = {
  scenarios: { readers: { executor: 'constant-vus', vus: 20, duration: '30s' } },
  thresholds: { http_req_failed: ['rate<0.01'], http_req_duration: ['p(95)<200'] },
};

export default function () {
  const q = QUERIES[Math.floor(Math.random() * QUERIES.length)];
  const res = http.get(`${BASE}/search?q=${encodeURIComponent(q)}`);
  check(res, { 'status is 200': (r) => r.status === 200 });
}
