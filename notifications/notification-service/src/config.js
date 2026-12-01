// All settings come from environment variables (ARCHITECTURE.md section 8).
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export function loadConfig(env = process.env) {
  return {
    service: 'notification-service',
    version: pkg.version,
    port: Number(env.PORT ?? 8080),
    jwtSecret: env.JWT_SECRET ?? 'dev-only-change-me',
    testDataEnabled: env.TEST_DATA_ENABLED === 'true',
    testDataKey: env.TEST_DATA_KEY ?? '',
    mongoUrl: env.MONGO_URL ?? 'mongodb://mongo:27017',
    mongoDb: env.MONGO_DB ?? 'notifications',
    kafkaBrokers: (env.KAFKA_BROKERS ?? 'kafka:9092').split(',').map((s) => s.trim()).filter(Boolean),
    consumerGroup: 'notification-service',
  };
}
