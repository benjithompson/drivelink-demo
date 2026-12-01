// HTTP behavior that needs no data store: auth, problems, correlation id, validation, hooks, health.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../../src/app.js';
import { mintToken } from '../../src/auth.js';
import { createMemoryCache } from '../../src/cache.js';
import { loadConfig } from '../../src/config.js';
import { createMemoryEvents } from '../../src/events.js';
import { silentLogger } from '../../src/log.js';

const config = { ...loadConfig({ JWT_SECRET: 'unit-secret', TEST_DATA_ENABLED: 'true', TEST_DATA_KEY: 'tdk' }) };
const car = { vin: 'DLEV26AURA0000101', owner_user_id: 'usr-1001', nickname: 'Aurora', model: 'Aurora EV', trim: null, year: 2026, color: null, powertrain: 'EV', image_key: 'k', data_pack_id: null };

function stubDb({ up = true } = {}) {
  return {
    ping: async () => {
      if (!up) throw new Error('down');
      return true;
    },
    getVehicle: async (vin) => (vin === car.vin ? car : null),
    listVehiclesByOwner: async (owner) => (owner === car.owner_user_id ? [car] : []),
    getCommand: async () => null,
  };
}

const make = (over = {}) =>
  buildApp({
    config: { ...config, ...over.config },
    db: over.db ?? stubDb(),
    cache: createMemoryCache(),
    events: createMemoryEvents(),
    tsp: over.tsp ?? {},
    identity: over.identity ?? { getPin: async () => '1234' },
    logger: silentLogger,
  });

const auth = (sub = 'usr-1001') => ({ authorization: `Bearer ${mintToken(config.jwtSecret, { sub })}` });

test('no token gives 401 TOKEN_EXPIRED as a problem, with the correlation id', async () => {
  const app = make();
  const res = await app.inject({ method: 'GET', url: '/v1/vehicles', headers: { 'x-correlation-id': 'corr-1' } });
  assert.equal(res.statusCode, 401);
  assert.match(res.headers['content-type'], /^application\/problem\+json/);
  assert.equal(res.headers['x-correlation-id'], 'corr-1');
  assert.deepEqual(res.json(), {
    type: 'https://drivelink.test/problems/token-expired',
    title: 'Session expired',
    status: 401,
    code: 'TOKEN_EXPIRED',
    detail: 'The access token is missing.',
    correlationId: 'corr-1',
  });
});

test('a correlation id is made when the request has none', async () => {
  const res = await make().inject({ method: 'GET', url: '/v1/vehicles', headers: auth() });
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['x-correlation-id'], /^[0-9a-f-]{36}$/);
  assert.deepEqual(res.json(), [{ vin: car.vin, nickname: 'Aurora', model: 'Aurora EV', year: 2026, powertrain: 'EV', imageKey: 'k' }]);
});

test('a VIN of another customer gives 404 NOT_FOUND', async () => {
  const res = await make().inject({ method: 'GET', url: `/v1/vehicles/${car.vin}/status`, headers: auth('usr-other') });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().code, 'NOT_FOUND');
});

test('sendCommand validates the type and the 4-digit PIN', async () => {
  const app = make();
  for (const payload of [{ type: 'FLY', pin: '1234' }, { type: 'LOCK', pin: '12' }, { type: 'LOCK', pin: 'abcd' }, { type: 'LOCK' }]) {
    const res = await app.inject({ method: 'POST', url: `/v1/vehicles/${car.vin}/commands`, headers: auth(), payload });
    assert.equal(res.statusCode, 400, JSON.stringify(payload));
    assert.equal(res.json().code, 'INVALID_REQUEST');
  }
});

test('sendCommand with a wrong PIN gives 403 INVALID_PIN and does not call the TSP', async () => {
  let tspCalls = 0;
  const app = make({ tsp: { sendCommand: async () => (tspCalls++, {}) } });
  const res = await app.inject({ method: 'POST', url: `/v1/vehicles/${car.vin}/commands`, headers: auth(), payload: { type: 'LOCK', pin: '0000' } });
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().code, 'INVALID_PIN');
  assert.equal(tspCalls, 0);
});

test('an upstream failure gives 500 INTERNAL on /v1', async () => {
  const { UpstreamError } = await import('../../src/problems.js');
  const app = make({ tsp: { getState: async () => { throw new UpstreamError('TSP', 'TSP did not answer.'); } } });
  const res = await app.inject({ method: 'GET', url: `/v1/vehicles/${car.vin}/status`, headers: auth() });
  assert.equal(res.statusCode, 500);
  assert.equal(res.json().code, 'INTERNAL');
  const internal = await app.inject({ method: 'GET', url: `/internal/vehicles/${car.vin}/status` });
  assert.equal(internal.statusCode, 502);
});

test('test data hooks: 403 without the key, 404 when the hooks are off', async () => {
  const on = make();
  assert.equal((await on.inject({ method: 'GET', url: '/internal/test-data/packs/pk-abc' })).statusCode, 403);
  assert.equal((await on.inject({ method: 'GET', url: '/internal/test-data/packs/pk-abc', headers: { 'x-test-data-key': 'wrong' } })).statusCode, 403);
  const off = make({ config: { testDataEnabled: false } });
  assert.equal((await off.inject({ method: 'GET', url: '/internal/test-data/packs/pk-abc', headers: { 'x-test-data-key': 'tdk' } })).statusCode, 404);
});

test('internal enroll validates the body', async () => {
  const res = await make().inject({ method: 'POST', url: '/internal/vehicles', payload: { vin: 'TOO-SHORT', ownerUserId: 'u' } });
  assert.equal(res.statusCode, 400);
});

test('agent command needs X-Actor', async () => {
  const res = await make().inject({ method: 'POST', url: `/internal/vehicles/${car.vin}/commands`, payload: { type: 'LOCK' } });
  assert.equal(res.statusCode, 400);
});

test('healthz: 200 UP, and 503 DOWN when Postgres is down', async () => {
  const up = await make().inject({ method: 'GET', url: '/healthz' });
  assert.equal(up.statusCode, 200);
  assert.deepEqual(up.json(), { status: 'UP', service: 'vehicle-service', version: config.version, dependencies: { postgres: 'UP', redis: 'UP', kafka: 'UP' } });
  const down = await make({ db: stubDb({ up: false }) }).inject({ method: 'GET', url: '/healthz' });
  assert.equal(down.statusCode, 503);
  assert.equal(down.json().status, 'DOWN');
  assert.equal(down.json().dependencies.postgres, 'DOWN');
});

test('an unknown route gives a 404 problem', async () => {
  const res = await make().inject({ method: 'GET', url: '/nothing' });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().code, 'NOT_FOUND');
});
