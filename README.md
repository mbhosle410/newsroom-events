# Newsroom events

When an editor publishes an article in the [Newsroom API](../newsroom-api), other
services need to know: search has to index it and caches have to drop the old copy.
This repo does that with Kafka, and runs the whole platform on Docker Compose or
Kubernetes with metrics, logs and traces.

What it shows:

- **The transactional outbox pattern.** The API writes the event in the same database
  transaction as the publish, and a relay sends it to Kafka. The article and its event
  can never disagree.
- **Kafka and event-driven microservices:** a topic with 3 partitions keyed by article
  ID (one article's events stay in order), consumer groups, at-least-once delivery.
- **Idempotent consumers** with retries, backoff and a dead-letter topic.
- **PostgreSQL full-text search** (`tsvector`, a GIN index, weighted ranking).
- **Kubernetes:** a Helm chart with Deployments, Services, a ConfigMap and Secret,
  readiness and liveness probes, ingress-nginx, an autoscaler, a PodDisruptionBudget,
  zero-downtime rolling updates and a migration Job.
- **Monitoring in the code:** OpenTelemetry traces that follow one request from the API
  through Kafka into both consumers, Prometheus metrics, a Grafana dashboard, JSON logs
  with trace IDs, and alerts on consumer lag and the outbox backlog.

## See it run

![One article published and followed through the outbox, Kafka, search, the cache and a trace](docs/demo/demo.gif)

One article goes from Asha's draft to Ravi's publish. The outbox relay sends it to Kafka
a fraction of a second after the commit, search indexes it, and a headline fix clears the cached
copy. Both consumer groups end at lag 0, and a single trace covers all four services.
The full run as a still is [demo-run.png](docs/demo/demo-run.png), and there's an
[MP4](docs/demo/demo.mp4) for sharing.

![Consumer lag, outbox backlog and events handled per second during two failure drills](docs/demo/drill-metrics.png)

Five minutes of traffic, about one publish every 2 seconds, with two outages:

- **Search stopped for 60 s:** the cache invalidator kept going. When search came back,
  it handled the 30 events that had waited within a second. Each consumer reports its own
  lag, so a stopped consumer shows a gap in the chart. `kafka-consumer-groups.sh` (see the [RUNBOOK](RUNBOOK.md)) shows the
  backlog from Kafka's side.
- **Kafka stopped for 45 s:** every publish still succeeded. 24 events waited in the
  outbox and were sent about 10 seconds after Kafka came back. Both consumers then caught
  up from a lag of 38 to 0.

The chart is drawn from the same PromQL queries as the Grafana dashboard. I recorded
both on Dec 24, 2026, on a cloud machine with Kafka, Postgres, Redis, Jaeger and
Prometheus in Docker and the four services running on Node. Keycloak's image couldn't be
downloaded there, so a local signing key stood in for it. `docker compose up --build`
below runs the full setup, Keycloak included.

## Architecture

```
 editor ──POST /publish──▶ Newsroom API ──one transaction──▶ articles + outbox_events (Postgres)
                                                                  │
                                         outbox relay (polls, SKIP LOCKED)
                                                                  ▼
                                    Kafka topic newsroom.articles.v1 (3 partitions, key = article ID)
                                         │                                    │
                         group search-indexer                    group cache-invalidator
                                         ▼                                    ▼
                    search service ──▶ search DB (tsvector, GIN)     Redis: DEL article:slug:<slug>
                     GET /search                                     (and a CDN purge, later)
                                         │ failures after 3 tries
                                         ▼
                              newsroom.articles.v1.dlt (dead letters, with the error)

 Every service ──traces──▶ Jaeger     ──/metrics──▶ Prometheus ──▶ Grafana, alerts
```

The relay lives in the newsroom-api repo (`src/outbox/`), because it reads the API's
outbox table. The consumers and the shared event contract live here.

## Run it with Docker Compose

Put both repos side by side (`projects/newsroom-api` and `projects/newsroom-events`),
then from this folder:

```bash
docker compose up --build
```

| What | Where |
| --- | --- |
| Newsroom API | http://localhost:3000 (docs at /docs) |
| Search | http://localhost:3200/search?q=monsoon |
| Keycloak | http://localhost:8080 |
| Jaeger (traces) | http://localhost:16686 |
| Prometheus (metrics, alerts) | http://localhost:9090 |
| Grafana (dashboard "Newsroom platform") | http://localhost:3001 |

Publish an article as in the newsroom-api README (`npm run token` there, sign in as
asha to write and ravi to publish), then:

```bash
curl -s 'localhost:3200/search?q=monsoon'
```

In Jaeger, pick the service `newsroom-api` and open the `POST /articles/:id/publish`
trace: it continues into `outbox-relay`, then `search` and `cache-invalidator`.

## Run it on Kubernetes (kind)

Steps for a Mac, from nothing to a working dashboard and back. Needs this repo and
newsroom-api side by side, Node 22, and these tools (once):

```bash
brew install colima docker docker-buildx kind kubernetes-cli helm
```

Homebrew prints how to let Docker find `docker-buildx`: add `cliPluginsExtraDirs` to
`~/.docker/config.json`. Run everything below from this folder.

**1. Start Docker.** On an 8 GB Mac, close heavy apps first: this takes up to 4 GB.

```bash
colima start --cpu 4 --memory 4 --disk 30
```

**2. Build and start everything.** Takes about 5 minutes. It's safe to run again.

```bash
./scripts/kind-up.sh
```

**3. Check the pods.** Every pod should be `Running`, except two `ingress-nginx-admission`
jobs that show `Completed`. The API should answer too.

```bash
kubectl get pods -A
curl -i http://newsroom.localtest.me/articles
```

`*.localtest.me` always points to 127.0.0.1, so there's nothing to add to `/etc/hosts`.

**4. Open Grafana and Jaeger.** Run each command in its own terminal tab and leave it
running.

```bash
kubectl port-forward svc/grafana 3002:3000
```

```bash
kubectl port-forward svc/jaeger 16686:16686
```

- Grafana: http://localhost:3002/d/newsroom
- Jaeger: http://localhost:16686

Grafana is on 3002 here because the sign-in in the next step needs port 3001.

**5. Publish test articles.** This opens Keycloak in your browser. Sign in as `ravi`,
an editor who can both write and publish; the demo password is in the newsroom-api README.

```bash
TOKEN=$(OIDC_ISSUER=http://auth.localtest.me/realms/newsroom node ../newsroom-api/scripts/get-token.mjs)
```

The token lasts 5 minutes. In the same terminal, publish 10 articles over about a
minute. Each line should end in `published`:

```bash
API=http://newsroom.localtest.me
for i in {1..10}; do
  id=$(curl -s -X POST $API/articles -H "Authorization: Bearer $TOKEN" \
    -H 'content-type: application/json' \
    -d "{\"title\": \"Monsoon test $i\", \"body\": \"The rains arrived.\", \"tags\": [\"Weather\"]}" | jq -r .id)
  curl -s -X POST "$API/articles/$id/submit" -H "Authorization: Bearer $TOKEN" > /dev/null
  curl -s -X POST "$API/articles/$id/publish" -H "Authorization: Bearer $TOKEN" | jq -r '"\(.title): \(.status)"'
  sleep 3
done
curl -s "$API/search?q=monsoon" | jq
```

Then look at:

- **Grafana:** "Events handled per second" fills in within about 30 seconds. "API errors
  (5xx)" says "No data" until a request fails, which is what you want.
- **Jaeger:** pick the service `newsroom-api` and open a `POST /articles/:id/publish`
  trace. It continues into the relay, `search` and `cache-invalidator`.

What it looked like on kind after publishing 10 articles:

![Grafana dashboard after the publishes: both consumers handled the events, and consumer lag stayed at 0](docs/demo/kind-grafana.png)

"API errors" is empty because no request failed.

![One publish in Jaeger: a single trace through the API, the relay, the cache invalidator and search](docs/demo/kind-publish-trace.png)

One publish, 841 ms from the API call to the article being indexed for search.

To see a deploy drop no requests: `bash scripts/rolling-update-drill.sh`.

**6. Stop or delete it.** Press Ctrl+C in the port-forward tabs, then pick one.

Pause it and free the memory. Articles are kept, but Kafka's topics aren't, so the
consumers crash after a restart until `kind-up.sh` creates the topics again:

```bash
colima stop
```

```bash
colima start && ./scripts/kind-up.sh
```

Delete the cluster and its data, but keep Colima and the built images for next time:

```bash
kind delete cluster --name newsroom
colima stop
```

Delete everything and free the disk space. This removes **all** Docker containers, images
and volumes in Colima, not only this project's:

```bash
colima delete --data
```

CI runs `helm lint` on the chart and validates every manifest against the Kubernetes 1.32
schemas (`kubeconform`, 36 resources). On Dec 24, 2026, `kind-up.sh` ran from an empty
cluster to every pod running on an 8 GB Apple silicon Mac.

## Tests

```bash
npm install
npm test        # starts throwaway Postgres and Redis with Testcontainers
```

17 tests here: the event contract, retries and dead-lettering (without Kafka), search
indexing against real Postgres (duplicates, out-of-order versions, ranking, the GIN
index), and cache deletes against real Redis. The outbox and relay tests (6) live in
newsroom-api, including two relays running at once never sending a row twice.

## Failure drills

Run on Docker Compose. Each one is a section in [RUNBOOK.md](RUNBOOK.md).

| Drill | What happened |
| --- | --- |
| Stop the search service, publish 3 articles, start it again | Lag built up on its partitions, then went to 0; all 3 were searchable |
| Stop Kafka, publish 2 articles | Both publishes still succeeded; 2 events waited in the outbox and were sent about 12 seconds after Kafka came back |
| Send a message that isn't JSON | Both consumers sent it to the dead-letter topic with the error, source offset and group, and kept going |

## Load test

`k6/search.js`, 20 users for 30 seconds against `GET /search`: p95 12.7 ms, about
2,775 requests per second, no errors. The index held only a handful of articles, so
this says more about the service than about Postgres search at scale. Publish more
articles (through the API, so they go through the outbox) and re-run it before quoting
numbers.

## Design choices

- **Outbox, not "write to Postgres, then send to Kafka".** Two separate writes can
  half-fail: the publish commits but the send fails, or the other way round. The outbox
  makes it one write; the relay turns it into at-least-once delivery.
- **`FOR UPDATE SKIP LOCKED` in the relay**, so you can run more than one relay without
  double-sending or blocking.
- **Key by article ID.** Kafka keeps order only within a partition, and a key always
  maps to the same partition, so one article's events arrive in order.
- **Idempotency in two layers.** A `processed_events` table skips redelivered event
  IDs, and the upsert only applies a higher `version`, so a late, older event can't
  overwrite a newer one.
- **Retries, then a dead-letter topic.** A message that keeps failing is moved aside
  with the error, so one bad message can't block its partition. Invalid messages skip
  the retries.
- **Each service owns its data.** Search has its own database, built only from
  events, so it can be rebuilt by replaying the topic.
- **Trace context travels with the event.** The API stores the `traceparent` in the
  outbox row; the relay sends it as a Kafka header; the consumers continue the trace.
- **Separate readiness and liveness checks.** A database outage takes pods out of
  traffic without restarting them all.
- **Migrations as a Helm hook Job**, not on pod start, so several replicas don't race.
- **Zero-downtime deploys:** `maxUnavailable: 0`, readiness probes, and a short
  `preStop` sleep so the ingress stops routing to a pod before it shuts down.

## What I'd change for production

- Managed Kafka (MSK, Confluent Cloud) or Strimzi with 3 brokers and replication
  factor 3, and managed Postgres and Redis.
- A schema registry (Avro or Protobuf) instead of JSON validated in code.
- Debezium reading the Postgres write-ahead log instead of a polling relay, once
  latency or volume needs it.
- A replay tool for the dead-letter topic, and alert routing (Alertmanager to Slack or
  PagerDuty).
- kafkajs is no longer actively maintained; I'd move to Confluent's
  `@confluentinc/kafka-javascript`, which has a KafkaJS-compatible API.
- Secrets from a secret manager, network policies, and resource limits tuned from load
  tests.

## Project layout

```
packages/shared/      event contract (zod), consumer loop with retries and DLT, lag metric, logger, tracing
services/search/      Kafka consumer + GET /search, full-text search in its own Postgres database
services/cache-invalidator/  Kafka consumer that deletes cached articles from Redis
charts/newsroom/      Helm chart for the platform's own services
k8s/infra/            local-only Postgres, Redis, Kafka, Keycloak, Jaeger, Prometheus, Grafana for kind
kind/                 cluster config
observability/        Prometheus config and alerts, Grafana dashboard
scripts/              kind-up.sh, rolling-update-drill.sh
k6/                   search load test
```

## What I learned

<!-- Two lines per working day: what you built, what surprised you. -->
