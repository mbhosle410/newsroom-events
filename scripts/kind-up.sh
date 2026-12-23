#!/usr/bin/env bash
# Builds everything and runs the platform on a local kind cluster.
# Needs: Docker, kind, kubectl, helm. Run from this repo, with newsroom-api next to it.
set -euo pipefail
cd "$(dirname "$0")/.."
API_REPO=../newsroom-api

echo "1. Cluster"
kind get clusters | grep -qx newsroom || kind create cluster --config kind/cluster.yaml

echo "2. ingress-nginx and metrics-server (the autoscaler needs CPU metrics)"
kubectl apply -f https://raw.githubusercontent.com/kubernetes/ingress-nginx/controller-v1.12.1/deploy/static/provider/kind/deploy.yaml
kubectl apply -f https://github.com/kubernetes-sigs/metrics-server/releases/download/v0.7.2/components.yaml
# kind's kubelets use self-signed certificates.
kubectl -n kube-system patch deployment metrics-server --type=json \
  -p '[{"op":"add","path":"/spec/template/spec/containers/0/args/-","value":"--kubelet-insecure-tls"}]' || true
# Not `kubectl wait` on the pod: that fails at once if the pod doesn't exist yet.
kubectl -n ingress-nginx rollout status deployment/ingress-nginx-controller --timeout=180s

echo "3. Images, built locally and loaded into the cluster (no registry needed)"
docker build -t newsroom-api:local "$API_REPO"
docker build -t newsroom-search:local --build-arg SERVICE=search .
docker build -t newsroom-cache-invalidator:local --build-arg SERVICE=cache-invalidator .
kind load docker-image --name newsroom newsroom-api:local newsroom-search:local newsroom-cache-invalidator:local

echo "4. Infrastructure"
kubectl create configmap keycloak-realm --from-file="$API_REPO/keycloak/newsroom-realm.json" \
  --dry-run=client -o yaml | kubectl apply -f -
for cm in datasources=provisioning/datasources providers=provisioning/dashboards dashboards=dashboards; do
  kubectl create configmap "grafana-${cm%%=*}" --from-file="observability/grafana/${cm#*=}" \
    --dry-run=client -o yaml | kubectl apply -f -
done
kubectl apply -f k8s/infra/
kubectl wait --for=condition=ready pod -l app=postgres --timeout=180s
kubectl wait --for=condition=ready pod -l app=kafka --timeout=300s

echo "5. The platform"
helm upgrade --install newsroom charts/newsroom --wait --timeout 5m
kubectl rollout status deployment/prometheus --timeout=180s
kubectl rollout status deployment/grafana --timeout=180s

kubectl get pods
echo
echo "API:      http://newsroom.localtest.me/articles"
echo "Search:   http://newsroom.localtest.me/search?q=monsoon"
echo "Keycloak: http://auth.localtest.me  (get a token: OIDC_ISSUER=http://auth.localtest.me/realms/newsroom npm run token, in newsroom-api)"
echo "Jaeger:   kubectl port-forward svc/jaeger 16686  then http://localhost:16686"
echo "Grafana:  kubectl port-forward svc/grafana 3002:3000  then http://localhost:3002/d/newsroom"
