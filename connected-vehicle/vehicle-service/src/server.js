// Entry point: connects the data stores, runs the migrations, starts the HTTP server.
import { buildApp } from './app.js';
import { createRedisCache } from './cache.js';
import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { createKafkaEvents } from './events.js';
import { createIdentityClient } from './identity.js';
import { createLogger } from './log.js';
import { createTspClient } from './tsp.js';

const config = loadConfig();
const logger = createLogger(config.service);

async function migrateWithRetry(db, { attempts = 30, delayMs = 2000 } = {}) {
  for (let i = 1; ; i++) {
    try {
      const files = await db.migrate();
      logger.info({ msg: 'migrations applied', files });
      return;
    } catch (err) {
      if (i >= attempts) throw err;
      logger.warn({ msg: 'postgres not ready, retrying', attempt: i, error: err.message });
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

async function main() {
  const db = createDb(config.databaseUrl, { logger });
  const cache = createRedisCache(config.redisUrl, { logger });
  const events = createKafkaEvents(config.kafkaBrokers, { logger });
  const tsp = createTspClient({ baseUrl: config.tspBaseUrl, apiKey: config.tspApiKey, timeoutMs: config.upstreamTimeoutMs, logger });
  const identity = createIdentityClient({ baseUrl: config.identityUrl, timeoutMs: config.upstreamTimeoutMs, logger });

  await migrateWithRetry(db);
  await cache.connect();
  // Kafka can come up later than the service. The first publish connects again when needed.
  events.connect().catch((err) => logger.warn({ msg: 'kafka not ready at start-up', error: err.message }));

  const app = buildApp({ config, db, cache, events, tsp, identity, logger });
  await app.listen({ host: '0.0.0.0', port: config.port });
  logger.info({ msg: 'listening', port: config.port, version: config.version, testDataEnabled: config.testDataEnabled });

  let closing = false;
  const shutdown = async (signal) => {
    if (closing) return;
    closing = true;
    logger.info({ msg: 'shutting down', signal });
    await app.close().catch(() => {});
    await events.close();
    await cache.close();
    await db.close().catch(() => {});
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  logger.error({ msg: 'start-up failed', error: err.message, stack: err.stack });
  process.exit(1);
});
