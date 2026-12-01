// Builds the Fastify app. All dependencies are passed in, so that tests can use fakes.
import Fastify from 'fastify';
import { installCommon } from './http.js';
import alertRoutes from './routes/alerts.js';

async function check(fn) {
  try {
    await fn();
    return 'UP';
  } catch {
    return 'DOWN';
  }
}

// deps = {config, logger, store, events} — events.ping() checks the Kafka consumer.
export async function buildApp({ config, logger, store, events }) {
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024 });
  const guards = installCommon(app, { config, logger });

  app.get('/healthz', async (req, reply) => {
    const [mongo, kafka] = await Promise.all([check(store.ping), check(events.ping)]);
    const dependencies = { mongo, kafka };
    const up = Object.values(dependencies).every((s) => s === 'UP');
    return reply.code(up ? 200 : 503).send({
      status: up ? 'UP' : 'DOWN',
      service: config.service,
      version: config.version,
      dependencies,
    });
  });

  await app.register(alertRoutes, { store, ...guards });
  return app;
}
