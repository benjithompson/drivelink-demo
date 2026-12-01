// Entry point: connects Mongo, creates the indexes, starts the event consumer and the HTTP server.
import { MongoClient } from 'mongodb';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { createMongoStore } from './store.js';
import { createEventConsumer } from './consumer.js';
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
  const mongo = new MongoClient(config.mongoUrl, { serverSelectionTimeoutMS: 3000, appName: config.service });
  const store = createMongoStore(mongo.db(config.mongoDb));
  await retry('mongo', async () => {
    await mongo.connect();
    await store.ensureIndexes();
  });
  logger.info({ msg: 'mongo ready', db: config.mongoDb });

  const events = createEventConsumer({ brokers: config.kafkaBrokers, groupId: config.consumerGroup, store, logger });
  // Kafka starts in the background. /healthz reports it DOWN until the consumer is in its group.
  retry('kafka', () => events.start(), { attempts: Infinity, delayMs: 3000 })
    .then(() => logger.info({ msg: 'event consumer running', brokers: config.kafkaBrokers, group: config.consumerGroup }));

  const app = await buildApp({ config, logger, store, events });
  await app.listen({ host: '0.0.0.0', port: config.port });
  logger.info({ msg: 'listening', port: config.port, version: config.version, testDataEnabled: config.testDataEnabled });

  const shutdown = async (signal) => {
    logger.info({ msg: 'shutting down', signal });
    await app.close().catch(() => {});
    await events.close();
    await mongo.close().catch(() => {});
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error({ msg: 'start-up failed', error: err.message, stack: err.stack });
  process.exit(1);
});
