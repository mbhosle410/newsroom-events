import pino from 'pino';

/**
 * JSON logs, one object per line. When tracing is on, the OpenTelemetry pino
 * instrumentation adds trace_id and span_id to every line logged inside a span,
 * so a log line in Grafana or Loki links straight to its trace in Jaeger.
 */
export function createLogger(service: string) {
  return pino({ base: { service }, level: process.env.LOG_LEVEL ?? 'info', timestamp: pino.stdTimeFunctions.isoTime });
}

export type Logger = ReturnType<typeof createLogger>;
