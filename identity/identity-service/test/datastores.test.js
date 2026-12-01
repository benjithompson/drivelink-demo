// Integration test against the running dev data stores (Postgres db `identity`, Redis db 0).
// It skips when the data stores are not reachable. Set IT_DATABASE_URL / IT_REDIS_URL to change the targets.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import Redis from 'ioredis';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createCrmClient } from '../src/crm.js';
import { createLogger } from '../src/logger.js';
import { createRefreshStore } from '../src/refresh-store.js';
import { createUsersRepo, runMigrations } from '../src/users-repo.js';
import { fakePublisher, silentLogger, startFakeCrm } from './helpers.js';

const DATABASE_URL = process.env.IT_DATABASE_URL ?? 'postgres://identity_svc:identity_svc@localhost:55442/identity';
const REDIS_URL = process.env.IT_REDIS_URL ?? 'redis://localhost:56379/0';
const KEY = 'it-key';
const PACK = `pk-it${randomBytes(3).toString('hex')}`;

let pool;
let redis;
let crm;
let app;
let reachable = false;

before(async () => {
  pool = new pg.Pool({ connectionString: DATABASE_URL, connectionTimeoutMillis: 1500, max: 3 });
  redis = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 0, connectTimeout: 1500, retryStrategy: () => null });
  try {
    await pool.query('SELECT 1');
    await redis.connect();
    await redis.ping();
    reachable = true;
  } catch {
    return;
  }
  await runMigrations(pool);
  crm = await startFakeCrm();
  app = await buildApp({
    config: loadConfig({ JWT_SECRET: 'it-secret', TEST_DATA_ENABLED: 'true', TEST_DATA_KEY: KEY, BCRYPT_ROUNDS: '4' }),
    logger: silentLogger,
    users: createUsersRepo(pool),
    refreshStore: createRefreshStore(redis, { ttlSec: 30 * 24 * 3600 }),
    publisher: fakePublisher(),
    crm: createCrmClient({ baseUrl: crm.url, apiToken: 't' }),
  });
});

after(async () => {
  if (reachable) {
    await pool.query('DELETE FROM users WHERE data_pack_id = $1', [PACK]).catch(() => {});
    await app?.close();
    await crm?.close();
  }
  await pool.end().catch(() => {});
  redis.disconnect();
});

test('customer life cycle against Postgres and Redis', async (t) => {
  if (!reachable) return t.skip('dev data stores are not reachable');
  const email = `${PACK}.u01@drivelink.test`;
  const headers = { 'x-data-pack-id': PACK, 'x-test-data-key': KEY };

  const created = await app.inject({ method: 'POST', url: '/internal/customers', headers, payload: { email, password: 'pw-123456', name: 'Ita Tester', pin: '4321', units: { distance: 'KM', temperature: 'C' } } });
  assert.equal(created.statusCode, 201, created.body);
  const { userId } = created.json();

  const dup = await app.inject({ method: 'POST', url: '/internal/customers', headers, payload: { email: email.toUpperCase(), password: 'x', name: 'Dup' } });
  assert.equal(dup.statusCode, 409);

  const token = await app.inject({ method: 'POST', url: '/v1/auth/token', payload: { email, password: 'pw-123456' } });
  assert.equal(token.statusCode, 200);
  const { accessToken, refreshToken } = token.json();
  assert.ok((await redis.ttl(`identity:refresh:${refreshToken}`)) > 29 * 24 * 3600);

  const me = await app.inject({ method: 'GET', url: '/v1/me', headers: { authorization: `Bearer ${accessToken}` } });
  assert.deepEqual(me.json(), { userId, name: 'Ita Tester', email, units: { distance: 'KM', temperature: 'C' } });

  const refreshed = await app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken } });
  assert.equal(refreshed.statusCode, 200);
  assert.equal(await redis.exists(`identity:refresh:${refreshToken}`), 0);

  const search = (await app.inject({ method: 'GET', url: `/internal/customers?q=${PACK}` })).json();
  assert.deepEqual(search.map((c) => c.userId), [userId]);

  const counts = (await app.inject({ method: 'GET', url: `/internal/test-data/packs/${PACK}`, headers })).json();
  assert.equal(counts.counts.customers, 1);

  const teardown = await app.inject({ method: 'DELETE', url: `/internal/test-data/packs/${PACK}`, headers });
  assert.deepEqual(teardown.json().deleted, { customers: 1, crmContacts: 1, refreshTokens: 1 });
  const zero = (await app.inject({ method: 'GET', url: `/internal/test-data/packs/${PACK}`, headers })).json();
  assert.equal(zero.counts.customers, 0);
  assert.equal(crm.contacts.size, 0);
});

test('logger writes one JSON line with ts, level and service', () => {
  const lines = [];
  createLogger('identity-service', { write: (l) => lines.push(l) }).info({ correlationId: 'c', method: 'GET', path: '/x', status: 200, ms: 1 });
  const rec = JSON.parse(lines[0]);
  assert.equal(rec.level, 'info');
  assert.equal(rec.service, 'identity-service');
  assert.ok(!Number.isNaN(Date.parse(rec.ts)));
});
