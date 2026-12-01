// Component test: the real app against the dev data stores (Postgres, Redis db 1, Kafka) and an
// in-test fake TSP and fake identity-service over HTTP. Skips when a data store is not reachable.
//
// Settings (defaults are the shared dev data stores on the host):
//   TEST_DATABASE_URL  postgres://vehicle_svc:vehicle_svc@localhost:55442/vehicle
//   TEST_REDIS_URL     redis://localhost:56379/1
//   TEST_KAFKA_BROKERS localhost:59092
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { Kafka, logLevel } from 'kafkajs';
import pg from 'pg';
import { buildApp } from '../../src/app.js';
import { mintToken } from '../../src/auth.js';
import { createRedisCache } from '../../src/cache.js';
import { loadConfig } from '../../src/config.js';
import { createDb } from '../../src/db.js';
import { TOPICS, createKafkaEvents } from '../../src/events.js';
import { createIdentityClient } from '../../src/identity.js';
import { silentLogger } from '../../src/log.js';
import { createTspClient } from '../../src/tsp.js';
import { createFakeIdentity } from '../fakes/identity.js';
import { createFakeTsp } from '../fakes/tsp.js';

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://vehicle_svc:vehicle_svc@localhost:55442/vehicle';
const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:56379/1';
const KAFKA_BROKERS = (process.env.TEST_KAFKA_BROKERS ?? 'localhost:59092').split(',');
const CONSUMER_GROUP = 'vehicle-service-component-test';

async function reachable() {
  const reasons = [];
  const client = new pg.Client({ connectionString: DATABASE_URL, connectionTimeoutMillis: 2000 });
  await client.connect().then(() => client.end()).catch((e) => reasons.push(`postgres: ${e.message || e.code}`));
  const cache = createRedisCache(REDIS_URL);
  await cache.connect();
  await cache.ping().catch((e) => reasons.push(`redis: ${e.message}`));
  await cache.close();
  cache.redis.disconnect();
  const admin = new Kafka({ brokers: KAFKA_BROKERS, connectionTimeout: 2000, retry: { retries: 0 }, logLevel: logLevel.NOTHING }).admin();
  await admin.connect().then(() => admin.disconnect()).catch((e) => reasons.push(`kafka: ${e.message || e.code}`));
  return reasons;
}

const unreachable = await reachable();
const skip = unreachable.length ? `data stores not reachable (${unreachable.join('; ')})` : false;

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const pick = (n) => Array.from(randomBytes(n), (b) => ALPHABET[b % ALPHABET.length]).join('');
const pack = pick(6);
const PACK_ID = `pk-${pack.toLowerCase()}`;
const EV_VIN = `DLEV26${pack}00001`;
const ICE_VIN = `DLGS26${pack}00002`;
const LONE_VIN = `DLEV26${pack}00003`;
const USER = `usr-ct-${pack.toLowerCase()}`;
const OTHER_USER = `usr-ct-other-${pack.toLowerCase()}`;
const PIN = '4321';
const SECRET = 'component-secret';
const TEST_DATA_KEY = 'component-test-data-key';

describe('vehicle-service component', { skip }, () => {
  let app, db, cache, events, tsp, identity, consumer;
  const seen = []; // events of this run, from Kafka

  const userAuth = (sub = USER) => ({ authorization: `Bearer ${mintToken(SECRET, { sub })}` });
  const call = (method, url, { headers = {}, payload, user = USER } = {}) =>
    app.inject({ method, url, payload, headers: { ...(url.startsWith('/v1') ? userAuth(user) : {}), ...headers } });

  async function waitForEvent(predicate, ms = 20000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const hit = seen.find(predicate);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.fail(`no matching event within ${ms} ms; seen: ${JSON.stringify(seen.map((e) => [e.type, e.data?.vin]))}`);
  }

  before(async () => {
    tsp = createFakeTsp({ apiKey: 'component-tsp-key' });
    identity = createFakeIdentity({ [USER]: { pin: PIN }, [OTHER_USER]: { pin: '1111' } });
    const config = {
      ...loadConfig({ JWT_SECRET: SECRET, TEST_DATA_ENABLED: 'true', TEST_DATA_KEY }),
      tspBaseUrl: await tsp.listen(),
      identityUrl: await identity.listen(),
      tspApiKey: 'component-tsp-key',
    };
    db = createDb(DATABASE_URL);
    await db.migrate();
    cache = createRedisCache(REDIS_URL);
    await cache.connect();
    events = createKafkaEvents(KAFKA_BROKERS);
    await events.connect();

    const kafka = new Kafka({ clientId: 'vehicle-service-component-test', brokers: KAFKA_BROKERS, logLevel: logLevel.NOTHING });
    consumer = kafka.consumer({ groupId: CONSUMER_GROUP });
    await consumer.connect();
    await consumer.subscribe({ topics: [TOPICS.command, TOPICS.lifecycle], fromBeginning: false });
    let ready;
    const joined = new Promise((r) => (ready = r));
    consumer.on(consumer.events.GROUP_JOIN, () => ready());
    await consumer.run({
      eachMessage: async ({ topic, message }) => {
        const e = JSON.parse(message.value.toString());
        if (e.dataPackId === PACK_ID || [EV_VIN, ICE_VIN, LONE_VIN].includes(e.data?.vin)) seen.push({ ...e, topic, key: message.key?.toString() });
      },
    });
    await joined;

    app = buildApp({
      config,
      db,
      cache,
      events,
      tsp: createTspClient({ baseUrl: config.tspBaseUrl, apiKey: config.tspApiKey, timeoutMs: 2000 }),
      identity: createIdentityClient({ baseUrl: config.identityUrl, timeoutMs: 2000 }),
      logger: silentLogger,
    });
  });

  after(async () => {
    // Safety net: remove what this run made, also after a failed test.
    await app?.inject({ method: 'DELETE', url: `/internal/test-data/packs/${PACK_ID}`, headers: { 'x-test-data-key': TEST_DATA_KEY } }).catch(() => {});
    await db?.deleteVehicle(LONE_VIN).catch(() => {});
    await app?.close();
    await consumer?.disconnect();
    await events?.close();
    await cache?.close();
    await db?.close();
    await tsp?.close();
    await identity?.close();
  });

  test('enroll two cars of one data pack', async () => {
    const ev = await call('POST', '/internal/vehicles', {
      headers: { 'x-data-pack-id': PACK_ID, 'x-caller': 'test-data-service', 'x-correlation-id': `corr-${pack}` },
      payload: { vin: EV_VIN, ownerUserId: USER, model: 'Aurora EV', trim: 'Limited AWD · Long Range', year: 2026, color: 'Glacier Blue', powertrain: 'EV', nickname: 'Aurora', imageKey: 'crossover-glacier-blue', trips: 5 },
    });
    assert.equal(ev.statusCode, 201, ev.body);
    assert.equal(ev.json().dataPackId, PACK_ID);
    assert.equal(ev.json().ownerUserId, USER);
    const enrollment = tsp.requests.find((r) => r.path === '/tsp/v1/enrollments' && r.body.vin === EV_VIN);
    assert.equal(enrollment.headers['x-tsp-api-key'], 'component-tsp-key');
    assert.equal(enrollment.headers['x-correlation-id'], `corr-${pack}`);
    assert.deepEqual(
      { ...enrollment.body, lat: Math.round(enrollment.body.lat * 10) / 10, lon: Math.round(enrollment.body.lon * 10) / 10 },
      { vin: EV_VIN, powertrain: 'EV', locked: true, batteryPct: 72, rangeMi: 226, fuelPct: null, odometerMi: 18452, lat: 47.6, lon: -122.3, acTargetPct: 80, dcTargetPct: 90 },
    );

    const ice = await call('POST', '/internal/vehicles', {
      headers: { 'x-data-pack-id': PACK_ID },
      payload: { vin: ICE_VIN, ownerUserId: USER, model: 'Solace', trim: 'SEL · 2.5L', year: 2025, color: 'Ember Red', powertrain: 'ICE', nickname: 'Solace', imageKey: 'sedan-ember-red', trips: 3, initialState: { odometerMi: 27310 } },
    });
    assert.equal(ice.statusCode, 201, ice.body);

    const dup = await call('POST', '/internal/vehicles', { payload: { vin: EV_VIN, ownerUserId: USER, model: 'X', year: 2026, powertrain: 'EV', nickname: 'X', imageKey: 'x' } });
    assert.equal(dup.statusCode, 409);

    const enrolled = await waitForEvent((e) => e.type === 'VehicleEnrolled' && e.data.vin === EV_VIN);
    assert.equal(enrolled.topic, 'vehicle.lifecycle.v1');
    assert.equal(enrolled.key, EV_VIN);
    assert.equal(enrolled.source, 'vehicle-service');
    assert.equal(enrolled.correlationId, `corr-${pack}`);
    assert.deepEqual(enrolled.data, { vin: EV_VIN, ownerUserId: USER, powertrain: 'EV', model: 'Aurora EV', nickname: 'Aurora', odometerMi: 18452 });
  });

  test('listVehicles shows only the cars of the caller', async () => {
    const mine = await call('GET', '/v1/vehicles');
    assert.equal(mine.statusCode, 200);
    assert.deepEqual(mine.json().map((v) => v.vin).sort(), [EV_VIN, ICE_VIN].sort());
    assert.deepEqual((await call('GET', '/v1/vehicles', { user: OTHER_USER })).json(), []);
  });

  test('status: EV and ICE shapes, X-Scenario forwarded, 404 for another customer', async () => {
    const ev = (await call('GET', `/v1/vehicles/${EV_VIN}/status`)).json();
    assert.equal(ev.locked, true);
    assert.equal(ev.connectivity, 'ONLINE');
    assert.equal(ev.batteryPct, 72);
    assert.equal(ev.charging.state, 'CHARGING');
    assert.equal(ev.fuelPct, undefined);

    const ice = (await call('GET', `/v1/vehicles/${ICE_VIN}/status`)).json();
    assert.equal(ice.fuelPct, 62);
    assert.equal(ice.oilLifePct, 41);
    assert.equal(ice.odometerMi, 27310);
    assert.equal(ice.batteryPct, undefined);
    assert.equal(ice.charging, undefined);

    const offline = await call('GET', `/v1/vehicles/${EV_VIN}/status`, { headers: { 'x-scenario': 'vehicle-offline' } });
    assert.equal(offline.json().connectivity, 'OFFLINE');
    const last = tsp.requests.findLast((r) => r.path.endsWith(`${EV_VIN}/state`));
    assert.equal(last.headers['x-scenario'], 'vehicle-offline');

    const foreign = await call('GET', `/v1/vehicles/${EV_VIN}/status`, { user: OTHER_USER });
    assert.equal(foreign.statusCode, 404);
    assert.equal(foreign.json().code, 'NOT_FOUND');
  });

  test('location and trips', async () => {
    const loc = (await call('GET', `/v1/vehicles/${EV_VIN}/location`)).json();
    assert.ok(Math.abs(loc.lat - 47.6) < 0.1 && Math.abs(loc.lon + 122.3) < 0.1);
    assert.equal(loc.locality, 'Harbor District');

    const trips = (await call('GET', `/v1/vehicles/${EV_VIN}/trips`)).json();
    assert.equal(trips.length, 5);
    assert.ok(trips.every((t) => t.efficiencyUnit === 'MI_PER_KWH'));
    assert.ok(new Date(trips[0].startedAt) > new Date(trips[1].startedAt), 'newest first');
    assert.equal((await call('GET', `/v1/vehicles/${EV_VIN}/trips?limit=2`)).json().length, 2);
    assert.equal((await call('GET', `/v1/vehicles/${EV_VIN}/trips?limit=99`)).statusCode, 400);
    assert.ok((await call('GET', `/v1/vehicles/${ICE_VIN}/trips`)).json().every((t) => t.efficiencyUnit === 'MPG'));
  });

  test('UNLOCK: wrong PIN 403, then QUEUED, PENDING, PENDING, SUCCEEDED, CommandCompleted, status unlocked', async () => {
    const wrong = await call('POST', `/v1/vehicles/${EV_VIN}/commands`, { payload: { type: 'UNLOCK', pin: '0000' } });
    assert.equal(wrong.statusCode, 403);
    assert.equal(wrong.json().code, 'INVALID_PIN');
    const lookup = identity.requests.findLast((r) => r.path === `/internal/customers/${USER}`);
    assert.equal(lookup.headers['x-caller'], 'vehicle-service');

    // Warm the status cache, so the test also proves the invalidation.
    assert.equal((await call('GET', `/v1/vehicles/${EV_VIN}/status`)).json().locked, true);

    const sent = await call('POST', `/v1/vehicles/${EV_VIN}/commands`, { payload: { type: 'UNLOCK', pin: PIN }, headers: { 'x-correlation-id': `corr-unlock-${pack}` } });
    assert.equal(sent.statusCode, 202, sent.body);
    const cmd = sent.json();
    assert.match(cmd.commandId, /^cmd-[0-9a-f]{8}$/);
    assert.equal(cmd.status, 'QUEUED');
    assert.equal(cmd.type, 'UNLOCK');
    assert.equal(sent.headers.location, `/v1/commands/${cmd.commandId}`);

    const statuses = [];
    for (let i = 0; i < 3; i++) {
      // The app sends its own X-Poll-Attempt. The server ignores it.
      const r = await call('GET', `/v1/commands/${cmd.commandId}`, { headers: { 'x-poll-attempt': '99' } });
      assert.equal(r.statusCode, 200);
      statuses.push(r.json().status);
    }
    assert.deepEqual(statuses, ['PENDING', 'PENDING', 'SUCCEEDED']);
    const polls = tsp.requests.filter((r) => r.path.startsWith('/tsp/v1/commands/'));
    assert.deepEqual(polls.slice(-3).map((r) => r.headers['x-poll-attempt']), ['1', '2', '3']);

    // After the final status the answer comes from the database.
    const again = await call('GET', `/v1/commands/${cmd.commandId}`);
    assert.equal(again.json().status, 'SUCCEEDED');
    assert.equal(tsp.requests.filter((r) => r.path.startsWith('/tsp/v1/commands/')).length, polls.length);

    const status = (await call('GET', `/v1/vehicles/${EV_VIN}/status`)).json();
    assert.equal(status.locked, false);

    const done = await waitForEvent((e) => e.type === 'CommandCompleted' && e.data.commandId === cmd.commandId);
    assert.equal(done.topic, 'vehicle.command.v1');
    assert.equal(done.dataPackId, PACK_ID);
    assert.deepEqual(done.data, { commandId: cmd.commandId, vin: EV_VIN, ownerUserId: USER, nickname: 'Aurora', type: 'UNLOCK', status: 'SUCCEEDED', actor: USER });
    assert.equal(seen.filter((e) => e.type === 'CommandCompleted' && e.data.commandId === cmd.commandId).length, 1);

    // Another customer cannot read the command.
    assert.equal((await call('GET', `/v1/commands/${cmd.commandId}`, { user: OTHER_USER })).statusCode, 404);
  });

  test('X-Scenario command-fails: PENDING, then FAILED DOOR_OPEN', async () => {
    const sent = (await call('POST', `/v1/vehicles/${EV_VIN}/commands`, { payload: { type: 'LOCK', pin: PIN } })).json();
    const headers = { 'x-scenario': 'command-fails' };
    const first = (await call('GET', `/v1/commands/${sent.commandId}`, { headers })).json();
    const second = (await call('GET', `/v1/commands/${sent.commandId}`, { headers })).json();
    assert.equal(first.status, 'PENDING');
    assert.deepEqual([second.status, second.reason], ['FAILED', 'DOOR_OPEN']);
    const done = await waitForEvent((e) => e.type === 'CommandCompleted' && e.data.commandId === sent.commandId);
    assert.equal(done.data.reason, 'DOOR_OPEN');
  });

  test('X-Scenario vehicle-offline: sendCommand gives 409 VEHICLE_OFFLINE', async () => {
    const res = await call('POST', `/v1/vehicles/${EV_VIN}/commands`, { payload: { type: 'LOCK', pin: PIN }, headers: { 'x-scenario': 'vehicle-offline' } });
    assert.equal(res.statusCode, 409);
    assert.match(res.headers['content-type'], /application\/problem\+json/);
    assert.equal(res.json().code, 'VEHICLE_OFFLINE');
    assert.equal(res.json().type, 'https://drivelink.test/problems/vehicle-offline');
  });

  test('internal API: lookups, agent command, command history', async () => {
    const list = (await call('GET', `/internal/vehicles?ownerUserId=${USER}`)).json();
    assert.equal(list.length, 2);
    const one = (await call('GET', `/internal/vehicles/${ICE_VIN}`)).json();
    assert.equal(one.ownerUserId, USER);
    assert.equal((await call('GET', `/internal/vehicles/${ICE_VIN}/status`)).json().fuelPct, 62);

    const sent = await call('POST', `/internal/vehicles/${ICE_VIN}/commands`, { payload: { type: 'START' }, headers: { 'x-actor': 'usr-agent-1', 'x-caller': 'care-bff' } });
    assert.equal(sent.statusCode, 202);
    const id = sent.json().commandId;
    let last;
    for (let i = 0; i < 3; i++) last = (await call('GET', `/internal/commands/${id}`)).json();
    assert.equal(last.status, 'SUCCEEDED');
    const done = await waitForEvent((e) => e.type === 'CommandCompleted' && e.data.commandId === id);
    assert.equal(done.data.actor, 'usr-agent-1');
    assert.equal((await call('GET', `/internal/vehicles/${ICE_VIN}/status`)).json().engineOn, true);

    const history = (await call('GET', `/internal/vehicles/${EV_VIN}/commands?limit=10`)).json();
    assert.equal(history.length, 2);
    assert.equal(history[0].type, 'LOCK');
    assert.equal(history[0].pollCount, 2);
    assert.equal(history[1].pollCount, 3);
  });

  test('DELETE /internal/vehicles/{vin} unenrolls a car', async () => {
    const res = await call('POST', '/internal/vehicles', { payload: { vin: LONE_VIN, ownerUserId: OTHER_USER, model: 'Aurora EV', year: 2026, powertrain: 'EV', nickname: 'Spare', imageKey: 'k', trips: 2 } });
    assert.equal(res.statusCode, 201);
    assert.ok(tsp.cars.has(LONE_VIN));
    assert.equal((await call('DELETE', `/internal/vehicles/${LONE_VIN}`)).statusCode, 204);
    assert.equal(tsp.cars.has(LONE_VIN), false);
    assert.equal((await call('GET', `/internal/vehicles/${LONE_VIN}`)).statusCode, 404);
    const gone = await waitForEvent((e) => e.type === 'VehicleUnenrolled' && e.data.vin === LONE_VIN);
    assert.deepEqual(gone.data, { vin: LONE_VIN, ownerUserId: OTHER_USER });
  });

  test('test data hooks: counts, then teardown removes rows, TSP enrollments and publishes VehicleUnenrolled', async () => {
    const headers = { 'x-test-data-key': TEST_DATA_KEY };
    const counts = await call('GET', `/internal/test-data/packs/${PACK_ID}`, { headers });
    assert.deepEqual(counts.json(), { packId: PACK_ID, service: 'vehicle-service', counts: { vehicles: 2, commands: 3, trips: 8 } });

    const del = await call('DELETE', `/internal/test-data/packs/${PACK_ID}`, { headers });
    assert.deepEqual(del.json(), { packId: PACK_ID, service: 'vehicle-service', deleted: { vehicles: 2, commands: 3, trips: 8 } });
    assert.equal(tsp.cars.has(EV_VIN) || tsp.cars.has(ICE_VIN), false);
    assert.deepEqual((await call('GET', `/internal/test-data/packs/${PACK_ID}`, { headers })).json().counts, { vehicles: 0, commands: 0, trips: 0 });
    assert.deepEqual((await call('GET', '/v1/vehicles')).json(), []);
    await waitForEvent((e) => e.type === 'VehicleUnenrolled' && e.data.vin === EV_VIN && e.dataPackId === PACK_ID);
    await waitForEvent((e) => e.type === 'VehicleUnenrolled' && e.data.vin === ICE_VIN);
  });
});
