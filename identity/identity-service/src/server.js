// Entry point: connects the data stores, runs migrations, starts the HTTP server.
import pg from 'pg';
import Redis from 'ioredis';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { createUsersRepo, runMigrations } from './users-repo.js';
import { createRefreshStore } from './refresh-store.js';
import { createKafkaPublisher } from './events.js';
import { createCrmClient } from './crm.js';
import { buildApp } from './app.js';

const config = loadConfig();
const logger = createLogger(config.service);

async function retry(what, fn, { attempts = 30, delayMs = 2000 } = {}) {
  for (let i = 1; ; i += 1) {
    try {
      return await fn();
    } catch (err) {
      if (i >= attempts) throw err;
      logger.warn({ msg: `${what} not ready, retry ${i}/${attempts}`, error: err.message });
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

async function main() {
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
  pool.on('error', (err) => logger.error({ msg: 'postgres pool error', error: err.message }));
  const files = await retry('postgres', () => runMigrations(pool));
  logger.info({ msg: 'migrations applied', files });

  const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 2, enableOfflineQueue: true });
  redis.on('error', (err) => logger.warn({ msg: 'redis error', error: err.message }));

  const publisher = createKafkaPublisher({ brokers: config.kafkaBrokers, logger });
  // Kafka connects in the background. /healthz reports it DOWN until it is connected.
  retry('kafka', () => publisher.connect(), { attempts: Infinity, delayMs: 3000 })
    .then(() => logger.info({ msg: 'kafka producer connected', brokers: config.kafkaBrokers }));

  const app = await buildApp({
    config,
    logger,
    users: createUsersRepo(pool),
    refreshStore: createRefreshStore(redis, { ttlSec: config.refreshTokenTtlSec }),
    publisher,
    crm: createCrmClient({ baseUrl: config.crmBaseUrl, apiToken: config.crmApiToken, timeoutMs: config.crmTimeoutMs }),
  });

  await app.listen({ host: '0.0.0.0', port: config.port });
  logger.info({ msg: 'listening', port: config.port, version: config.version, testDataEnabled: config.testDataEnabled });

  const shutdown = async (signal) => {
    logger.info({ msg: 'shutting down', signal });
    await app.close().catch(() => {});
    await publisher.close();
    redis.disconnect();
    await pool.end().catch(() => {});
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error({ msg: 'start-up failed', error: err.message, stack: err.stack });
  process.exit(1);
});
