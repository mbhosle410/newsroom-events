#!/usr/bin/env bash
# Proves a deploy drops no requests: load the API with k6 while Kubernetes
# replaces every API pod, then check that no request failed.
set -euo pipefail
cd "$(dirname "$0")/.."

cat > /tmp/rolling.js <<'K6'
import http from 'k6/http';
import { check } from 'k6';
export const options = { vus: 10, duration: '60s', thresholds: { http_req_failed: ['rate==0'] } };
export default function () {
  check(http.get('http://newsroom.localtest.me/articles?limit=5'), { ok: (r) => r.status === 200 });
}
K6

docker run --rm -i --network host grafana/k6 run - < /tmp/rolling.js &
K6_PID=$!
sleep 10
echo "Restarting every API pod while k6 runs..."
kubectl rollout restart deployment/api
kubectl rollout status deployment/api --timeout=120s
wait $K6_PID && echo "No failed requests during the rollout."
