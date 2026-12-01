// Component tests: the Fastify app with the in-memory store.
import { beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { fakeStore, silentLogger } from './helpers.js';

const KEY = 'unit-key';
const SECRET = 'unit-secret';
let app;
let store;
let events;

const token = (sub, opts = {}) => jwt.sign({ email: 'a@drivelink.test', name: 'A', role: 'CUSTOMER' }, opts.secret ?? SECRET, {
  algorithm: 'HS256', issuer: opts.iss ?? 'drivelink-identity', audience: 'drivelink', subject: sub, expiresIn: 3600,
});
const auth = (sub) => ({ authorization: `Bearer ${token(sub)}` });
const key = { 'x-test-data-key': KEY };

const seed = (body, headers = {}) => app.inject({ method: 'POST', url: '/internal/test-data/alerts', payload: body, headers: { ...key, ...headers } });

const baseline = [
  { id: 'alr-900', userId: 'usr-1001', vin: 'DLGS25SLACE000202', type: 'SERVICE_DUE', severity: 'INFO', title: 'Service due soon', body: 'Solace is due for an oil change in 500 miles.', createdAt: '2026-09-30T09:00:00Z', read: true },
  { id: 'alr-901', userId: 'usr-1001', vin: 'DLEV26AURA0000101', type: 'CHARGE_COMPLETE', severity: 'INFO', title: 'Charge complete', body: 'Aurora reached its 80% charge limit.', createdAt: '2026-10-02T06:12:00Z', read: false },
];

beforeEach(async () => {
  if (app) await app.close();
  store = fakeStore();
  events = { ping: async () => {} };
  app = await buildApp({ config: loadConfig({ JWT_SECRET: SECRET, TEST_DATA_ENABLED: 'true', TEST_DATA_KEY: KEY }), logger: silentLogger, store, events });
});

describe('listAlerts', () => {
  test('returns the alerts of the token user, newest first, in the listAlerts example shape', async () => {
    for (const a of baseline) assert.equal((await seed(a, { 'x-data-pack-id': 'baseline' })).statusCode, 201);
    await seed({ userId: 'usr-other', type: 'LOW_RANGE', severity: 'WARN', title: 't', body: 'b' });
    const res = await app.inject({ method: 'GET', url: '/v1/alerts', headers: auth('usr-1001') });
    assert.equal(res.statusCode, 200);
    // Same body as api-platform/contracts/mobile-api/examples/listAlerts/200.default.json.
    assert.deepEqual(res.json(), [
      { id: 'alr-901', vin: 'DLEV26AURA0000101', type: 'CHARGE_COMPLETE', severity: 'INFO', title: 'Charge complete', body: 'Aurora reached its 80% charge limit.', createdAt: '2026-10-02T06:12:00Z', read: false },
      { id: 'alr-900', vin: 'DLGS25SLACE000202', type: 'SERVICE_DUE', severity: 'INFO', title: 'Service due soon', body: 'Solace is due for an oil change in 500 miles.', createdAt: '2026-09-30T09:00:00Z', read: true },
    ]);
    const byVin = await app.inject({ method: 'GET', url: '/v1/alerts?vin=DLGS25SLACE000202', headers: auth('usr-1001') });
    assert.deepEqual(byVin.json().map((a) => a.id), ['alr-900']);
  });

  test('needs a valid token', async () => {
    for (const headers of [{}, { authorization: `Bearer ${token('usr-1', { secret: 'x' })}` }, { authorization: `Bearer ${token('usr-1', { iss: 'x' })}` }]) {
      const res = await app.inject({ method: 'GET', url: '/v1/alerts', headers });
      assert.equal(res.statusCode, 401);
      assert.equal(res.json().code, 'TOKEN_EXPIRED');
      assert.equal(res.json().type, 'https://drivelink.test/problems/token-expired');
    }
  });
});

describe('markAlertRead', () => {
  test('marks an own alert as read with 204', async () => {
    const { id } = (await seed({ userId: 'usr-1', type: 'DOOR_OPEN', severity: 'WARN', title: 't', body: 'b' })).json();
    assert.match(id, /^alr-[0-9a-f]{12}$/);
    const res = await app.inject({ method: 'POST', url: `/v1/alerts/${id}/read`, headers: auth('usr-1') });
    assert.equal(res.statusCode, 204);
    assert.equal(res.body, '');
    assert.equal(store.alerts.get(id).read, true);
  });

  test('returns 404 for an unknown alert or an alert of another user', async () => {
    const { id } = (await seed({ userId: 'usr-1', type: 'DOOR_OPEN', severity: 'WARN', title: 't', body: 'b' })).json();
    for (const [alertId, sub] of [['alr-nope', 'usr-1'], [id, 'usr-2']]) {
      const res = await app.inject({ method: 'POST', url: `/v1/alerts/${alertId}/read`, headers: auth(sub) });
      assert.equal(res.statusCode, 404);
      assert.equal(res.json().code, 'NOT_FOUND');
    }
    assert.equal(store.alerts.get(id).read, false);
  });
});

describe('internal API and test data hooks', () => {
  test('GET /internal/alerts adds userId and needs userId or vin', async () => {
    await seed(baseline[1]);
    const res = await app.inject({ method: 'GET', url: '/internal/alerts?vin=DLEV26AURA0000101', headers: { 'x-caller': 'care-bff' } });
    assert.equal(res.json()[0].userId, 'usr-1001');
    assert.equal((await app.inject({ method: 'GET', url: '/internal/alerts' })).statusCode, 400);
  });

  test('seed hook rejects a bad key, a bad body and a duplicate id', async () => {
    assert.equal((await seed(baseline[0], { 'x-test-data-key': 'wrong' })).statusCode, 403);
    assert.equal((await seed({ userId: 'u', type: 'NOPE', severity: 'INFO', title: 't', body: 'b' })).statusCode, 400);
    assert.equal((await seed(baseline[0])).statusCode, 201);
    assert.equal((await seed(baseline[0])).statusCode, 409);
  });

  test('pack counts and teardown', async () => {
    await seed(baseline[0], { 'x-data-pack-id': 'pk-abc234' });
    await seed(baseline[1]);
    await store.upsertOwner({ vin: 'V1', ownerUserId: 'usr-1', nickname: 'n', dataPackId: 'pk-abc234' });
    const counts = await app.inject({ method: 'GET', url: '/internal/test-data/packs/pk-abc234', headers: key });
    assert.deepEqual(counts.json(), { packId: 'pk-abc234', service: 'notification-service', counts: { alerts: 1, vehicleOwners: 1 } });
    const del = await app.inject({ method: 'DELETE', url: '/internal/test-data/packs/pk-abc234', headers: key });
    assert.deepEqual(del.json(), { packId: 'pk-abc234', service: 'notification-service', deleted: { alerts: 1, vehicleOwners: 1 } });
    assert.equal(store.alerts.size, 1);
  });

  test('hooks are off when TEST_DATA_ENABLED is not true', async () => {
    const off = await buildApp({ config: loadConfig({ TEST_DATA_KEY: KEY }), logger: silentLogger, store, events });
    assert.equal((await off.inject({ method: 'GET', url: '/internal/test-data/packs/pk-abc234', headers: key })).statusCode, 404);
    await off.close();
  });
});

describe('healthz', () => {
  test('UP, and 503 DOWN when Kafka is down', async () => {
    const up = await app.inject({ method: 'GET', url: '/healthz' });
    assert.deepEqual(up.json(), { status: 'UP', service: 'notification-service', version: '1.0.0', dependencies: { mongo: 'UP', kafka: 'UP' } });
    events.ping = async () => { throw new Error('down'); };
    const down = await app.inject({ method: 'GET', url: '/healthz', headers: { 'x-correlation-id': 'c-1' } });
    assert.equal(down.statusCode, 503);
    assert.equal(down.json().status, 'DOWN');
    assert.equal(down.headers['x-correlation-id'], 'c-1');
  });
});
