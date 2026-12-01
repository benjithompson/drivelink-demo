// Integration test against the running dev Mongo (db `notifications`). It skips when Mongo is not reachable.
// It does not publish to Kafka: the event topics are shared with other services. It calls the consumer handler directly.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { MongoClient } from 'mongodb';
import { createMongoStore } from '../src/store.js';
import { createEventConsumer } from '../src/consumer.js';
import { silentLogger } from './helpers.js';

const MONGO_URL = process.env.IT_MONGO_URL ?? 'mongodb://localhost:57017';
const PACK = `pk-it${randomBytes(3).toString('hex')}`;
const VIN = `DLEV26${randomBytes(3).toString('hex').toUpperCase()}00001`;
const USER = `usr-it-${PACK}`;

let client;
let store;
let reachable = false;

before(async () => {
  client = new MongoClient(MONGO_URL, { serverSelectionTimeoutMS: 1500 });
  try {
    await client.connect();
    store = createMongoStore(client.db('notifications'));
    await store.ensureIndexes();
    reachable = true;
  } catch {
    // skip
  }
});

after(async () => {
  if (reachable) {
    await store.deletePack(PACK).catch(() => {});
    await client.db('notifications').collection('processed_events').deleteMany({ dataPackId: PACK }).catch(() => {});
  }
  await client.close().catch(() => {});
});

const env = (type, data, n) => ({
  eventId: `${PACK}-${n}`, type, version: 1, occurredAt: new Date(Date.UTC(2026, 10, 1, 8, 0, n)).toISOString(),
  source: 'it', correlationId: `c-${n}`, dataPackId: PACK, data,
});
const message = (e) => ({ topic: 't', partition: 0, message: { offset: '0', value: Buffer.from(JSON.stringify(e)) } });

test('consumer handler against Mongo: owner projection, alert, idempotency, teardown', async (t) => {
  if (!reachable) return t.skip('dev Mongo is not reachable');
  const consumer = createEventConsumer({ brokers: ['localhost:1'], groupId: 'unused', store, logger: silentLogger });

  await consumer.handle(message(env('VehicleEnrolled', { vin: VIN, ownerUserId: USER, powertrain: 'EV', model: 'Aurora EV', nickname: 'Aurora', odometerMi: 5 }, 1)));
  const unlock = env('CommandCompleted', { commandId: 'cmd-it', vin: VIN, ownerUserId: USER, type: 'UNLOCK', status: 'SUCCEEDED', actor: USER }, 2);
  await consumer.handle(message(unlock));
  await consumer.handle(message(unlock));
  await consumer.handle({ topic: 't', partition: 0, message: { offset: '1', value: Buffer.from('not json') } });

  const alerts = await store.listAlerts({ userId: USER });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].type, 'DOOR_UNLOCKED');
  assert.equal(alerts[0].body, 'Aurora was unlocked.');
  assert.equal(alerts[0].dataPackId, PACK);
  assert.match(alerts[0].id, /^alr-/);

  assert.equal(await store.markRead(alerts[0].id, 'usr-someone-else'), false);
  assert.equal(await store.markRead(alerts[0].id, USER), true);

  assert.deepEqual(await store.countPack(PACK), { alerts: 1, vehicleOwners: 1 });
  assert.deepEqual(await store.deletePack(PACK), { alerts: 1, vehicleOwners: 1 });
  assert.deepEqual(await store.countPack(PACK), { alerts: 0, vehicleOwners: 0 });
});
