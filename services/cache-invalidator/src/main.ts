import { createHttpServer, createKafka, createLogger, registerLagGauge, startConsumer, TOPIC } from '@newsroom/shared';
import Redis from 'ioredis';
import { collectDefaultMetrics, Registry } from 'prom-client';
import { invalidate } from './invalidate';

const GROUP_ID = 'cache-invalidator';

async function main() {
  const logger = createLogger('cache-invalidator');
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });

  // Unlike the API, this service wants Redis errors to throw: a failed delete
  // should be retried and, if it keeps failing, dead-lettered.
  const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: 2 });

  const kafka = createKafka('cache-invalidator');
  const admin = kafka.admin();
  await admin.connect();
  registerLagGauge(registry, admin, GROUP_ID, TOPIC);

  let consuming = false;
  const http = createHttpServer(registry, () => consuming);
  await http.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 3300) });

  const { consumer, producer } = await startConsumer({
    kafka,
    groupId: GROUP_ID,
    topic: TOPIC,
    logger,
    registry,
    handle: (event) => invalidate(redis, event),
  });
  consuming = true;
  logger.info('cache invalidator started');

  const shutdown = async () => {
    consuming = false;
    await consumer.disconnect();
    await Promise.all([producer.disconnect(), admin.disconnect(), http.close()]);
    redis.disconnect();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
