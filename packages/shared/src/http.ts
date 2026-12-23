import Fastify, { FastifyInstance } from 'fastify';
import { Registry } from 'prom-client';

/** /health and /metrics, shared by every service. Add routes before calling listen(). */
export function createHttpServer(registry: Registry, isHealthy: () => boolean): FastifyInstance {
  const app = Fastify({ logger: false });
  app.get('/health', async (_, reply) => reply.code(isHealthy() ? 200 : 503).send({ status: isHealthy() ? 'ok' : 'down' }));
  app.get('/metrics', async (_, reply) => reply.type(registry.contentType).send(await registry.metrics()));
  return app;
}
