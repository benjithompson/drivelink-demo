// Component tests: the Fastify app with in-memory fakes and a fake CRM HTTP server.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createCrmClient, splitName } from '../src/crm.js';
import { signAccessToken } from '../src/routes/public.js';
import { fakePublisher, fakeRefreshStore, fakeUsersRepo, silentLogger, startFakeCrm } from './helpers.js';

const KEY = 'unit-test-key';
let crm;
let app;
let users;
let refreshStore;
let publisher;
let config;

before(async () => { crm = await startFakeCrm(); });
after(async () => { await crm.close(); });

beforeEach(async () => {
  if (app) await app.close();
  config = loadConfig({ JWT_SECRET: 'unit-secret', TEST_DATA_ENABLED: 'true', TEST_DATA_KEY: KEY, BCRYPT_ROUNDS: '4' });
  users = fakeUsersRepo();
  refreshStore = fakeRefreshStore();
  publisher = fakePublisher();
  crm.contacts.clear();
  crm.requests.length = 0;
  app = await buildApp({
    config,
    logger: silentLogger,
    users,
    refreshStore,
    publisher,
    crm: createCrmClient({ baseUrl: crm.url, apiToken: 'crm-token' }),
  });
});

const createCustomer = (body, headers = {}) =>
  app.inject({ method: 'POST', url: '/internal/customers', payload: body, headers: { 'x-caller': 'test-data-service', ...headers } });

const alex = { email: 'Alex.Rivera@drivelink.test', password: 'demo-password', name: 'Alex Rivera', pin: '1234' };

describe('splitName', () => {
  test('splits the first word from the rest', () => {
    assert.deepEqual(splitName('Alex Rivera'), { firstName: 'Alex', lastName: 'Rivera' });
    assert.deepEqual(splitName('  Maria de la Cruz '), { firstName: 'Maria', lastName: 'de la Cruz' });
    assert.deepEqual(splitName('Cher'), { firstName: 'Cher', lastName: '' });
  });
});

describe('POST /internal/customers', () => {
  test('creates the user and the CRM contact, and publishes CustomerRegistered', async () => {
    const res = await createCustomer(alex, { 'x-data-pack-id': 'pk-abc234', 'x-correlation-id': 'corr-1', 'x-scenario': 'default' });
    assert.equal(res.statusCode, 201);
    const body = res.json();
    assert.match(body.userId, /^usr-[0-9a-f-]{36}$/);
    assert.equal(body.email, 'alex.rivera@drivelink.test');
    assert.equal(body.role, 'CUSTOMER');
    assert.equal(body.crmContactId, `C-${body.userId}`);
    assert.equal(res.headers['x-correlation-id'], 'corr-1');

    const crmCall = crm.requests[0];
    assert.equal(crmCall.method, 'POST');
    assert.equal(crmCall.headers.authorization, 'Bearer crm-token');
    assert.equal(crmCall.headers['x-correlation-id'], 'corr-1');
    assert.equal(crmCall.headers['x-scenario'], 'default');
    assert.deepEqual(
      { externalId: crmCall.body.externalId, firstName: crmCall.body.firstName, lastName: crmCall.body.lastName },
      { externalId: body.userId, firstName: 'Alex', lastName: 'Rivera' },
    );

    assert.equal(users.rows.get(body.userId).dataPackId, 'pk-abc234');
    assert.equal(publisher.sent.length, 1);
    const { topic, key, value } = publisher.sent[0];
    assert.equal(topic, 'identity.customer.v1');
    assert.equal(key, body.userId);
    assert.equal(value.type, 'CustomerRegistered');
    assert.equal(value.source, 'identity-service');
    assert.equal(value.correlationId, 'corr-1');
    assert.equal(value.dataPackId, 'pk-abc234');
    assert.deepEqual(value.data, { userId: body.userId, email: body.email, name: 'Alex Rivera', crmContactId: body.crmContactId });
  });

  test('returns 409 for a duplicate email (case-insensitive)', async () => {
    assert.equal((await createCustomer(alex)).statusCode, 201);
    const res = await createCustomer({ ...alex, email: 'ALEX.RIVERA@drivelink.test' });
    assert.equal(res.statusCode, 409);
    assert.match(res.headers['content-type'], /^application\/problem\+json/);
    assert.equal(res.json().code, 'CONFLICT');
  });

  test('returns 502 and keeps no user when the CRM fails', async () => {
    const res = await createCustomer(alex, { 'x-scenario': 'crm-unavailable' });
    assert.equal(res.statusCode, 502);
    assert.equal(res.json().code, 'UPSTREAM_UNAVAILABLE');
    assert.equal(users.rows.size, 0);
    assert.equal(publisher.sent.length, 0);
  });

  test('removes user and CRM contact when the event bus fails', async () => {
    publisher.fail = true;
    const res = await createCustomer(alex);
    assert.equal(res.statusCode, 500);
    assert.equal(users.rows.size, 0);
    assert.equal(crm.contacts.size, 0);
  });

  test('accepts a fixed userId only with the test data key', async () => {
    const denied = await createCustomer({ ...alex, userId: 'usr-1001' });
    assert.equal(denied.statusCode, 403);
    const ok = await createCustomer({ ...alex, userId: 'usr-1001' }, { 'x-test-data-key': KEY, 'x-data-pack-id': 'baseline' });
    assert.equal(ok.statusCode, 201);
    assert.equal(ok.json().userId, 'usr-1001');
    assert.equal(ok.json().crmContactId, 'C-usr-1001');
  });

  test('rejects a bad body with 400 INVALID_REQUEST', async () => {
    const res = await createCustomer({ email: 'not-an-email', password: 'x', name: 'A', pin: '12' });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().code, 'INVALID_REQUEST');
    assert.ok(res.json().correlationId);
  });
});

describe('public auth API', () => {
  test('createToken returns the contract shape and a valid JWT', async () => {
    const { userId } = (await createCustomer(alex)).json();
    const res = await app.inject({ method: 'POST', url: '/v1/auth/token', payload: { email: 'alex.rivera@drivelink.test', password: 'demo-password' } });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.deepEqual(Object.keys(body).sort(), ['accessToken', 'expiresIn', 'refreshToken']);
    assert.equal(body.expiresIn, 3600);
    assert.match(body.refreshToken, /^rt-/);
    const claims = jwt.verify(body.accessToken, 'unit-secret', { algorithms: ['HS256'], issuer: 'drivelink-identity', audience: 'drivelink' });
    assert.equal(claims.sub, userId);
    assert.equal(claims.role, 'CUSTOMER');
    assert.equal(claims.email, 'alex.rivera@drivelink.test');
    assert.equal(claims.name, 'Alex Rivera');
    assert.equal(claims.exp - claims.iat, 3600);
    assert.ok(claims.jti);
  });

  test('createToken with a wrong password returns 401 INVALID_CREDENTIALS', async () => {
    await createCustomer(alex);
    for (const payload of [{ email: alex.email, password: 'wrong' }, { email: 'nobody@drivelink.test', password: 'x' }]) {
      const res = await app.inject({ method: 'POST', url: '/v1/auth/token', payload });
      assert.equal(res.statusCode, 401);
      const p = res.json();
      assert.equal(p.code, 'INVALID_CREDENTIALS');
      assert.equal(p.type, 'https://drivelink.test/problems/invalid-credentials');
      assert.equal(p.title, 'Sign-in failed');
      assert.equal(p.detail, 'The email or password is not correct.');
    }
  });

  test('refreshToken rotates: the old refresh token works only once', async () => {
    await createCustomer(alex);
    const first = (await app.inject({ method: 'POST', url: '/v1/auth/token', payload: alex })).json();
    const second = await app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: first.refreshToken } });
    assert.equal(second.statusCode, 200);
    assert.notEqual(second.json().refreshToken, first.refreshToken);
    const replay = await app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: first.refreshToken } });
    assert.equal(replay.statusCode, 401);
    assert.equal(replay.json().code, 'TOKEN_EXPIRED');
  });

  test('getMe returns the getMe example shape with MI/F defaults', async () => {
    await createCustomer({ ...alex, userId: 'usr-1001' }, { 'x-test-data-key': KEY });
    const { accessToken } = (await app.inject({ method: 'POST', url: '/v1/auth/token', payload: alex })).json();
    const res = await app.inject({ method: 'GET', url: '/v1/me', headers: { authorization: `Bearer ${accessToken}` } });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), {
      userId: 'usr-1001',
      name: 'Alex Rivera',
      email: 'alex.rivera@drivelink.test',
      units: { distance: 'MI', temperature: 'F' },
    });
  });

  test('getMe without a token, or with a token of another issuer or secret, returns 401 TOKEN_EXPIRED', async () => {
    const user = { userId: 'usr-x', email: 'x@drivelink.test', name: 'X', role: 'CUSTOMER' };
    const wrongSecret = signAccessToken(user, { secret: 'other', ttlSec: 60 });
    const wrongIssuer = jwt.sign({}, 'unit-secret', { algorithm: 'HS256', issuer: 'someone', audience: 'drivelink', subject: 'usr-x' });
    const expired = jwt.sign({ exp: Math.floor(Date.now() / 1000) - 10 }, 'unit-secret', { algorithm: 'HS256', issuer: 'drivelink-identity', audience: 'drivelink', subject: 'usr-x' });
    for (const auth of [undefined, `Bearer ${wrongSecret}`, `Bearer ${wrongIssuer}`, `Bearer ${expired}`]) {
      const res = await app.inject({ method: 'GET', url: '/v1/me', headers: auth ? { authorization: auth } : {} });
      assert.equal(res.statusCode, 401);
      assert.equal(res.json().code, 'TOKEN_EXPIRED');
    }
  });
});

describe('internal lookups', () => {
  test('GET /internal/customers/{userId} returns pin only to vehicle-service', async () => {
    const { userId } = (await createCustomer(alex)).json();
    const care = await app.inject({ method: 'GET', url: `/internal/customers/${userId}`, headers: { 'x-caller': 'care-bff' } });
    assert.equal(care.statusCode, 200);
    assert.equal(care.json().pin, undefined);
    const vehicle = await app.inject({ method: 'GET', url: `/internal/customers/${userId}`, headers: { 'x-caller': 'vehicle-service' } });
    assert.equal(vehicle.json().pin, '1234');
    const missing = await app.inject({ method: 'GET', url: '/internal/customers/usr-nope' });
    assert.equal(missing.statusCode, 404);
  });

  test('GET /internal/customers searches by email and by text', async () => {
    await createCustomer(alex);
    await createCustomer({ email: 'sam.lee@drivelink.test', password: 'p', name: 'Sam Lee' });
    const byEmail = (await app.inject({ method: 'GET', url: '/internal/customers?email=SAM.LEE@drivelink.test' })).json();
    assert.deepEqual(byEmail.map((c) => c.name), ['Sam Lee']);
    const byText = (await app.inject({ method: 'GET', url: '/internal/customers?q=rivera' })).json();
    assert.deepEqual(byText.map((c) => c.name), ['Alex Rivera']);
    assert.deepEqual(Object.keys(byText[0]).sort(), ['createdAt', 'crmContactId', 'email', 'name', 'role', 'userId']);
  });

  test('DELETE /internal/customers/{userId} deletes the CRM contact, revokes tokens and publishes CustomerDeleted', async () => {
    const { userId } = (await createCustomer(alex)).json();
    const { refreshToken } = (await app.inject({ method: 'POST', url: '/v1/auth/token', payload: alex })).json();
    const res = await app.inject({ method: 'DELETE', url: `/internal/customers/${userId}` });
    assert.equal(res.statusCode, 204);
    assert.equal(users.rows.size, 0);
    assert.equal(crm.contacts.size, 0);
    assert.equal(publisher.sent.at(-1).value.type, 'CustomerDeleted');
    assert.deepEqual(publisher.sent.at(-1).value.data, { userId });
    const refresh = await app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken } });
    assert.equal(refresh.statusCode, 401);
  });
});

describe('test data hooks', () => {
  test('need the X-Test-Data-Key header', async () => {
    const res = await app.inject({ method: 'GET', url: '/internal/test-data/packs/pk-abc234' });
    assert.equal(res.statusCode, 403);
    assert.equal(res.json().code, 'FORBIDDEN');
  });

  test('are off when TEST_DATA_ENABLED is not true', async () => {
    const off = await buildApp({
      config: loadConfig({ TEST_DATA_KEY: KEY }), logger: silentLogger, users, refreshStore, publisher,
      crm: createCrmClient({ baseUrl: crm.url, apiToken: 't' }),
    });
    const res = await off.inject({ method: 'GET', url: '/internal/test-data/packs/pk-abc234', headers: { 'x-test-data-key': KEY } });
    assert.equal(res.statusCode, 404);
    const fixed = await off.inject({ method: 'POST', url: '/internal/customers', payload: { ...alex, userId: 'usr-1001' }, headers: { 'x-test-data-key': KEY } });
    assert.equal(fixed.statusCode, 403);
    await off.close();
  });

  test('count and tear down a pack, with its CRM contacts', async () => {
    const h = { 'x-data-pack-id': 'pk-abc234' };
    await createCustomer(alex, h);
    await createCustomer({ email: 'pk-abc234.u02@drivelink.test', password: 'p', name: 'Second User' }, h);
    await createCustomer({ email: 'other@drivelink.test', password: 'p', name: 'Not In Pack' });
    const key = { 'x-test-data-key': KEY };
    const counts = await app.inject({ method: 'GET', url: '/internal/test-data/packs/pk-abc234', headers: key });
    assert.deepEqual(counts.json(), { packId: 'pk-abc234', service: 'identity-service', counts: { customers: 2 } });

    const del = await app.inject({ method: 'DELETE', url: '/internal/test-data/packs/pk-abc234', headers: key });
    assert.equal(del.statusCode, 200);
    assert.deepEqual(del.json(), { packId: 'pk-abc234', service: 'identity-service', deleted: { customers: 2, crmContacts: 2, refreshTokens: 0 } });
    assert.equal(crm.contacts.size, 1);
    const deletedEvents = publisher.sent.filter((e) => e.value.type === 'CustomerDeleted');
    assert.equal(deletedEvents.length, 2);
    assert.ok(deletedEvents.every((e) => e.value.dataPackId === 'pk-abc234'));
    const after = await app.inject({ method: 'GET', url: '/internal/test-data/packs/pk-abc234', headers: key });
    assert.equal(after.json().counts.customers, 0);
  });
});

describe('common rules', () => {
  test('healthz reports UP with dependencies', async () => {
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), {
      status: 'UP', service: 'identity-service', version: '1.0.0',
      dependencies: { postgres: 'UP', redis: 'UP', kafka: 'UP' },
    });
  });

  test('healthz returns 503 DOWN when a dependency is down', async () => {
    publisher.ping = async () => { throw new Error('down'); };
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    assert.equal(res.statusCode, 503);
    assert.equal(res.json().status, 'DOWN');
    assert.equal(res.json().dependencies.kafka, 'DOWN');
  });

  test('makes a correlation id when the request has none, and unknown routes give a 404 problem', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/nothing' });
    assert.equal(res.statusCode, 404);
    assert.match(res.headers['x-correlation-id'], /^[0-9a-f-]{36}$/);
    assert.equal(res.json().correlationId, res.headers['x-correlation-id']);
  });

  test('writes one JSON log line per request', async () => {
    const lines = [];
    const logged = await buildApp({
      config, users, refreshStore, publisher, crm: createCrmClient({ baseUrl: crm.url, apiToken: 't' }),
      logger: { info: (f) => lines.push(f), warn() {}, error() {} },
    });
    await logged.inject({ method: 'GET', url: '/healthz?x=1', headers: { 'x-correlation-id': 'c-9' } });
    await logged.close();
    assert.equal(lines.length, 1);
    assert.deepEqual({ ...lines[0], ms: 0 }, { correlationId: 'c-9', method: 'GET', path: '/healthz', status: 200, ms: 0 });
  });
});
