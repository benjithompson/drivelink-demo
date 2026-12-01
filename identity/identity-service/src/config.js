// All settings come from environment variables (ARCHITECTURE.md section 8).
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export function loadConfig(env = process.env) {
  return {
    service: 'identity-service',
    version: pkg.version,
    port: Number(env.PORT ?? 8080),
    jwtSecret: env.JWT_SECRET ?? 'dev-only-change-me',
    accessTokenTtlSec: 3600,
    refreshTokenTtlSec: 30 * 24 * 3600,
    bcryptRounds: Number(env.BCRYPT_ROUNDS ?? 10),
    testDataEnabled: env.TEST_DATA_ENABLED === 'true',
    testDataKey: env.TEST_DATA_KEY ?? '',
    databaseUrl: env.DATABASE_URL ?? 'postgres://identity_svc:identity_svc@postgres:5432/identity',
    redisUrl: env.REDIS_URL ?? 'redis://redis:6379/0',
    kafkaBrokers: (env.KAFKA_BROKERS ?? 'kafka:9092').split(',').map((s) => s.trim()).filter(Boolean),
    crmBaseUrl: (env.CRM_BASE_URL ?? 'http://upstream-sim:8080').replace(/\/+$/, ''),
    crmApiToken: env.CRM_API_TOKEN ?? '',
    crmTimeoutMs: Number(env.CRM_TIMEOUT_MS ?? 5000),
  };
}
