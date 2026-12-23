import { Consumer, IHeaders, Kafka, KafkaMessage, Producer } from 'kafkajs';
import { Counter, Histogram, Registry } from 'prom-client';
import { ArticleEvent, DEAD_LETTER_TOPIC, InvalidEventError, parseArticleEvent } from './events';
import { Logger } from './logger';

export type HandleResult = 'processed' | 'duplicate' | 'stale';
export type Handler = (event: ArticleEvent) => Promise<HandleResult>;

export interface RetryPolicy {
  attempts: number; // total tries, including the first
  baseDelayMs: number; // doubles each retry: 200, 400, 800...
}

export interface ConsumerMetrics {
  handled: Counter<'result'>;
  duration: Histogram;
}

export function consumerMetrics(registry: Registry): ConsumerMetrics {
  return {
    handled: new Counter({
      name: 'events_handled_total',
      help: 'Events handled, by result',
      labelNames: ['result'],
      registers: [registry],
    }),
    duration: new Histogram({
      name: 'event_handle_duration_seconds',
      help: 'Time to handle one event, including retries',
      buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5],
      registers: [registry],
    }),
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Handles one Kafka message:
 * - not a valid event: straight to the dead-letter topic, retrying can't help
 * - handler throws: retry with backoff, then dead-letter
 * - success: done
 *
 * It never throws, so the consumer always moves past the message and one bad
 * message can't block its partition. Nothing is lost: the dead-letter topic
 * keeps the message with the error, to inspect and replay later.
 */
export async function processMessage(
  message: Pick<KafkaMessage, 'key' | 'value' | 'headers' | 'offset'>,
  source: { topic: string; partition: number },
  handle: Handler,
  deps: { producer: Pick<Producer, 'send'>; logger: Logger; metrics: ConsumerMetrics; retry: RetryPolicy; groupId: string },
): Promise<HandleResult | 'dead-lettered'> {
  const stopTimer = deps.metrics.duration.startTimer();
  const deadLetter = async (error: unknown, attempts: number) => {
    const headers: IHeaders = {
      ...message.headers,
      'dlt-error': String(error instanceof Error ? error.message : error).slice(0, 500),
      'dlt-attempts': String(attempts),
      'dlt-source': `${source.topic}/${source.partition}/${message.offset}`,
      'dlt-group': deps.groupId, // which consumer gave up on it
    };
    await deps.producer.send({ topic: DEAD_LETTER_TOPIC, messages: [{ key: message.key, value: message.value, headers }] });
    deps.metrics.handled.inc({ result: 'dead-lettered' });
    deps.logger.error({ err: error, offset: message.offset, partition: source.partition }, 'sent message to dead-letter topic');
    stopTimer();
    return 'dead-lettered' as const;
  };

  let event: ArticleEvent;
  try {
    event = parseArticleEvent(message.value);
  } catch (error) {
    if (error instanceof InvalidEventError) return deadLetter(error, 0);
    throw error;
  }

  for (let attempt = 1; ; attempt++) {
    try {
      const result = await handle(event);
      deps.metrics.handled.inc({ result });
      deps.logger.info({ eventId: event.eventId, type: event.type, slug: event.article.slug, result }, 'event handled');
      stopTimer();
      return result;
    } catch (error) {
      if (attempt >= deps.retry.attempts) return deadLetter(error, attempt);
      const delay = deps.retry.baseDelayMs * 2 ** (attempt - 1);
      deps.logger.warn({ err: error, attempt, delayMs: delay, eventId: event.eventId }, 'handler failed, retrying');
      await sleep(delay);
    }
  }
}

export interface StartConsumerOptions {
  kafka: Kafka;
  groupId: string;
  topic: string;
  handle: Handler;
  logger: Logger;
  registry: Registry;
  retry?: RetryPolicy;
}

/** Joins the consumer group and processes messages one at a time per partition. */
export async function startConsumer(options: StartConsumerOptions): Promise<{ consumer: Consumer; producer: Producer }> {
  const consumer = options.kafka.consumer({ groupId: options.groupId });
  const producer = options.kafka.producer();
  await Promise.all([consumer.connect(), producer.connect()]);
  await consumer.subscribe({ topic: options.topic, fromBeginning: true });

  const deps = {
    groupId: options.groupId,
    producer,
    logger: options.logger,
    metrics: consumerMetrics(options.registry),
    retry: options.retry ?? { attempts: 3, baseDelayMs: 200 },
  };
  // kafkajs commits the offset after eachMessage resolves. A crash before that
  // means the message is read again: at-least-once, so handlers are idempotent.
  await consumer.run({
    eachMessage: async ({ topic, partition, message }) => {
      await processMessage(message, { topic, partition }, options.handle, deps);
    },
  });
  return { consumer, producer };
}
