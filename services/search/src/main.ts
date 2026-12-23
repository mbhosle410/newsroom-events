import {
  createHttpServer,
  createKafka,
  createLogger,
  registerLagGauge,
  startConsumer,
  TOPIC,
} from '@newsroom/shared';
import { collectDefaultMetrics, Registry } from 'prom-client';
import { createPool, migrate } from './db';
import { indexEvent, search } from './indexer';

const GROUP_ID = 'search-indexer';

async function main() {
  const logger = createLogger('search');
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });

  const pool = createPool();
  const applied = await migrate(pool);
  if (applied.length) logger.info({ applied }, 'migrations applied');

  const kafka = createKafka('search');
  const admin = kafka.admin();
  await admin.connect();
  registerLagGauge(registry, admin, GROUP_ID, TOPIC);

  let consuming = false;
  const http = createHttpServer(registry, () => consuming);
  http.get<{ Querystring: { q?: string; limit?: string; tag?: string } }>('/search', async (req, reply) => {
    const q = (req.query.q ?? '').trim();
    if (q.length < 2) return reply.code(400).send({ message: 'q must be at least 2 characters' });
    const limit = Math.min(Math.max(Number(req.query.limit ?? 10) || 10, 1), 50);
    return { query: q, results: await search(pool, q, limit, req.query.tag) };
  });
  await http.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 3200) });

  const { consumer, producer } = await startConsumer({
    kafka,
    groupId: GROUP_ID,
    topic: TOPIC,
    logger,
    registry,
    handle: (event) => indexEvent(pool, event),
  });
  consuming = true;
  logger.info('search service started');

  const shutdown = async () => {
    logger.info('shutting down');
    consuming = false;
    await consumer.disconnect(); // leaves the group cleanly, so partitions move at once
    await Promise.all([producer.disconnect(), admin.disconnect(), http.close()]);
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
