import { Admin } from 'kafkajs';
import { Gauge, Registry } from 'prom-client';

/**
 * Consumer lag = newest offset in a partition minus the group's committed offset:
 * how many messages are waiting. Growing lag means the consumer can't keep up or
 * is stuck. This is the number the alert watches.
 */
export function registerLagGauge(registry: Registry, admin: Admin, groupId: string, topic: string): Gauge<'partition'> {
  const gauge: Gauge<'partition'> = new Gauge({
    name: 'kafka_consumer_lag',
    help: 'Messages waiting to be processed, per partition',
    labelNames: ['partition'],
    registers: [registry],
    // Computed when Prometheus scrapes, so it costs nothing in between.
    collect: async () => {
      const [latest, [committed]] = await Promise.all([
        admin.fetchTopicOffsets(topic),
        admin.fetchOffsets({ groupId, topics: [topic] }),
      ]);
      for (const p of latest) {
        const done = committed?.partitions.find((c) => c.partition === p.partition)?.offset ?? '-1';
        const lag = Number(p.high) - (Number(done) < 0 ? Number(p.low) : Number(done));
        gauge.set({ partition: String(p.partition) }, Math.max(lag, 0));
      }
    },
  });
  return gauge;
}
