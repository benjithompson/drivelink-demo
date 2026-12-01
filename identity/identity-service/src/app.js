// Builds the Fastify app. All dependencies are passed in, so that tests can use fakes.
import Fastify from 'fastify';
import { installCommon } from './http.js';
import { createCustomerService } from './customers.js';
import publicRoutes from './routes/public.js';
import internalRoutes from './routes/internal.js';

async function check(fn) {
  try {
    await fn();
    return 'UP';
  } catch {
    return 'DOWN';
  }
}

// deps = {config, logger, users, refreshStore, publisher, crm}
export async function buildApp(deps) {
  const { config, logger, users, refreshStore, publisher, crm } = deps;
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024 });
  const guards = installCommon(app, { config, logger });
  const customers = createCustomerService({ config, users, crm, refreshStore, publisher, logger });

  app.get('/healthz', async (req, reply) => {
    const [postgres, redis, kafka] = await Promise.all([check(users.ping), check(refreshStore.ping), check(publisher.ping)]);
    const dependencies = { postgres, redis, kafka };
    const up = Object.values(dependencies).every((s) => s === 'UP');
    return reply.code(up ? 200 : 503).send({
      status: up ? 'UP' : 'DOWN',
      service: config.service,
      version: config.version,
      dependencies,
    });
  });

  await app.register(publicRoutes, { config, users, refreshStore, requireUser: guards.requireUser });
  await app.register(internalRoutes, { users, customers, ...guards });
  return app;
}
