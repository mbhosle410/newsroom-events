import { Kafka, logLevel } from 'kafkajs';

export function createKafka(clientId: string): Kafka {
  return new Kafka({
    clientId,
    brokers: (process.env.KAFKA_BROKERS ?? 'localhost:9094').split(','),
    logLevel: logLevel.WARN,
  });
}
