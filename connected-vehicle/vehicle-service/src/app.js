// Fastify application. All dependencies come in as arguments, so tests can replace them.
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { ProblemError, UpstreamError, problemBody, problems } from './problems.js';
import { createVehicleService } from './service.js';
import { publicRoutes } from './routes/public.js';
import { internalRoutes } from './routes/internal.js';
import { testDataRoutes } from './routes/test-data.js';

const withTimeout = (promise, ms) =>
  Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`timeout after ${ms} ms`)), ms).unref())]);

export function buildApp({ config, db, cache, events, tsp, identity, logger }) {
  const app = Fastify({
    logger: false,
    genReqId: () => randomUUID(),
  });
  const service = createVehicleService({ db, cache, events, tsp, config, logger });
  app.decorate('deps', { config, db, cache, events, tsp, identity, logger, service });

  app.addHook('onRequest', async (request, reply) => {
    request.startedAt = process.hrtime.bigint();
    const incoming = request.headers['x-correlation-id'];
    request.correlationId = typeof incoming === 'string' && incoming.trim() ? incoming.trim() : randomUUID();
    const scenario = request.headers['x-scenario'];
    request.ctx = {
      correlationId: request.correlationId,
      scenario: typeof scenario === 'string' && scenario !== '' ? scenario : undefined,
      dataPackId: typeof request.headers['x-data-pack-id'] === 'string' ? request.headers['x-data-pack-id'] : undefined,
    };
    reply.header('x-correlation-id', request.correlationId);
  });

  app.addHook('onResponse', async (request, reply) => {
    const ms = Number(process.hrtime.bigint() - request.startedAt) / 1e6;
    const line = {
      correlationId: request.correlationId,
      method: request.method,
      path: request.url.split('?')[0],
      status: reply.statusCode,
      ms: Math.round(ms * 10) / 10,
    };
    if (request.headers['x-caller']) line.caller = request.headers['x-caller'];
    if (request.ctx?.scenario) line.scenario = request.ctx.scenario;
    (reply.statusCode >= 500 ? logger.error : logger.info)(line);
  });

  app.setErrorHandler((err, request, reply) => {
    let problem;
    if (err instanceof ProblemError) {
      problem = err;
    } else if (err.validation) {
      problem = problems.invalidRequest(`${err.validationContext ?? 'request'} ${err.validation[0]?.instancePath ?? ''} ${err.validation[0]?.message ?? err.message}`.replace(/\s+/g, ' ').trim());
    } else if (err.statusCode >= 400 && err.statusCode < 500) {
      problem = problems.invalidRequest(err.message);
    } else if (err instanceof UpstreamError) {
      // The public contract lists 500 for every server-side failure. Internal callers get 502.
      const status = request.url.startsWith('/v1/') ? 500 : 502;
      problem = problems.internal(err.message, status);
      logger.warn({ msg: 'upstream failure', target: err.target, upstreamStatus: err.upstreamStatus, error: err.message, correlationId: request.correlationId });
    } else {
      problem = problems.internal();
      logger.error({ msg: 'unhandled error', error: err.message, stack: err.stack, correlationId: request.correlationId });
    }
    reply.code(problem.status).type('application/problem+json').send(problemBody(problem, request.correlationId));
  });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).type('application/problem+json').send(problemBody(problems.notFound(`No route for ${request.method} ${request.url.split('?')[0]}.`), request.correlationId));
  });

  app.get('/healthz', async (request, reply) => {
    const check = async (fn) => {
      try {
        return (await withTimeout(fn(), 2000)) ? 'UP' : 'DOWN';
      } catch {
        return 'DOWN';
      }
    };
    const [postgres, redis, kafka] = await Promise.all([check(() => db.ping()), check(() => cache.ping()), check(() => events.ping())]);
    // Redis is a cache only: without it the service still answers (slower). Postgres and Kafka are required.
    const up = postgres === 'UP' && kafka === 'UP';
    reply.code(up ? 200 : 503);
    return { status: up ? 'UP' : 'DOWN', service: config.service, version: config.version, dependencies: { postgres, redis, kafka } };
  });

  app.register(publicRoutes, { prefix: '/v1' });
  app.register(internalRoutes, { prefix: '/internal' });
  app.register(testDataRoutes, { prefix: '/internal/test-data' });

  return app;
}
