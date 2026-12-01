// Settings come only from environment variables (ARCHITECTURE.md section 8).
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export function loadConfig(env = process.env) {
  return {
    service: 'vehicle-service',
    version: pkg.version,
    port: Number(env.PORT ?? 8080),
    jwtSecret: env.JWT_SECRET ?? 'dev-only-change-me',
    testDataEnabled: env.TEST_DATA_ENABLED === 'true',
    testDataKey: env.TEST_DATA_KEY ?? '',
    databaseUrl: env.DATABASE_URL ?? 'postgres://vehicle_svc:vehicle_svc@postgres:5432/vehicle',
    redisUrl: env.REDIS_URL ?? 'redis://redis:6379/1',
    kafkaBrokers: (env.KAFKA_BROKERS ?? 'kafka:9092').split(',').map((b) => b.trim()).filter(Boolean),
    tspBaseUrl: (env.TSP_BASE_URL ?? 'http://upstream-sim:8080').replace(/\/+$/, ''),
    tspApiKey: env.TSP_API_KEY ?? '',
    identityUrl: (env.IDENTITY_URL ?? 'http://identity-service:8080').replace(/\/+$/, ''),
    upstreamTimeoutMs: Number(env.UPSTREAM_TIMEOUT_MS ?? 5000),
    statusCacheTtlS: 5,
    pinCacheTtlS: 60,
  };
}
