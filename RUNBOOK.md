# Newsroom events runbook

Commands are for Docker Compose. On Kubernetes, use `kubectl logs deploy/<name>`,
`kubectl rollout restart deploy/<name>` and `kubectl exec statefulset/kafka -- ...`.

## Consumer lag

**Alert:** `KafkaConsumerLagHigh`: a consumer group is more than 100 messages behind
for 2 minutes.

1. Is the consumer running? `docker compose ps search cache-invalidator`
2. Read its logs for repeated errors: `docker compose logs --tail 100 search`
3. See the lag per partition:
   ```bash
   docker compose exec kafka /opt/kafka/bin/kafka-consumer-groups.sh \
     --bootstrap-server localhost:9092 --describe --group search-indexer
   ```
   - Lag on one partition only: one slow or stuck message. Check the logs for retries.
   - Lag on all partitions: the consumer is down or too slow. Restart it, or add
     replicas, up to the number of partitions (3).
4. If its dependency is down (the search database, Redis), fix that first. The
   consumer catches up by itself.

Drill: stopping `search` and publishing 3 articles built up lag; starting it again
brought lag back to 0 and all 3 were searchable.

## Outbox backlog

**Alert:** `OutboxBacklog`: more than 50 events written but not sent, for 2 minutes.
Publishing still works; other services are just not hearing about it.

1. Is the relay running and healthy? `docker compose ps relay`
2. Is Kafka up? `docker compose ps kafka`, and the relay logs for `relay failed`.
3. How many are waiting:
   ```bash
   docker compose exec db psql -U newsroom -c "select count(*) from outbox_events where sent_at is null"
   ```
4. Once Kafka and the relay are back, the backlog drains in order. Nothing to replay.

Drill: with Kafka stopped, two publishes succeeded and their events waited in the
outbox; they were sent about 12 seconds after Kafka restarted.

## Dead letters

**Alert:** `EventsDeadLettered`: a consumer gave up on a message.

1. Read the dead-letter topic with headers:
   ```bash
   docker compose exec kafka /opt/kafka/bin/kafka-console-consumer.sh \
     --bootstrap-server localhost:9092 --topic newsroom.articles.v1.dlt \
     --from-beginning --property print.headers=true
   ```
   `dlt-error` says why, `dlt-group` which consumer, `dlt-source` the original
   topic, partition and offset.
2. `dlt-attempts:0` means the message was invalid and retrying can't help: find the
   producer bug. A number above 0 means processing kept failing: fix the cause.
3. To replay after a fix, send the message back to `newsroom.articles.v1`. Consumers
   are idempotent, so a replay is safe.

Drill: a non-JSON message went to the dead-letter topic from both consumers, and both
kept processing the next messages.

## API errors

**Alert:** `ApiErrorRateHigh`: more than 5% of API requests return 5xx for 5 minutes.

1. Grafana, "Newsroom platform": which route?
2. `docker compose logs --tail 200 api`
3. `curl localhost:3000/health`: `db: down` means Postgres. `redis: down` only slows
   reads; it doesn't cause errors.
4. A bad deploy: roll back (`helm rollback newsroom` on Kubernetes).

## Rebuild the search index

The search database is built only from events, so it can be thrown away:

```bash
docker compose stop search
docker compose exec db psql -U newsroom -d search -c "TRUNCATE search_documents, processed_events"
docker compose exec kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 \
  --group search-indexer --topic newsroom.articles.v1 --reset-offsets --to-earliest --execute
docker compose start search
```

This only works while the topic still holds every event. Kafka deletes old messages
after its retention period (7 days by default), so for a full rebuild either keep the
topic compacted by article ID or rebuild from the API's database.
