// Unit tests of the event to alert rules.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { applyEvent, planFor } from '../src/rules.js';
import { envelope, fakeStore } from './helpers.js';

const VIN = 'DLEV26AURA0000101';
const cmd = (data) => envelope('CommandCompleted', { commandId: 'cmd-1', vin: VIN, ownerUserId: 'usr-1001', nickname: 'Aurora', actor: 'usr-1001', ...data });

describe('planFor', () => {
  test('VehicleEnrolled stores the owner projection and makes no alert', () => {
    const plan = planFor(envelope('VehicleEnrolled', { vin: VIN, ownerUserId: 'usr-1001', powertrain: 'EV', model: 'Aurora EV', nickname: 'Aurora', odometerMi: 10 }));
    assert.deepEqual(plan, [{ kind: 'upsertOwner', owner: { vin: VIN, ownerUserId: 'usr-1001', nickname: 'Aurora', model: 'Aurora EV', dataPackId: 'pk-abc234' } }]);
  });

  test('UNLOCK SUCCEEDED makes DOOR_UNLOCKED INFO', () => {
    const env = cmd({ type: 'UNLOCK', status: 'SUCCEEDED' });
    const [a] = planFor(env);
    assert.equal(a.kind, 'alert');
    assert.deepEqual({ ...a.alert, createdAt: undefined }, {
      userId: 'usr-1001', vin: VIN, type: 'DOOR_UNLOCKED', severity: 'INFO', title: 'Vehicle unlocked',
      body: 'Aurora was unlocked.', createdAt: undefined, read: false, dataPackId: 'pk-abc234', sourceEventId: env.eventId,
    });
    assert.equal(a.alert.createdAt.toISOString(), env.occurredAt);
  });

  test('FAILED with DOOR_OPEN makes DOOR_OPEN WARN; other failures make no alert', () => {
    const [a] = planFor(cmd({ type: 'LOCK', status: 'FAILED', reason: 'DOOR_OPEN' }));
    assert.equal(a.alert.type, 'DOOR_OPEN');
    assert.equal(a.alert.severity, 'WARN');
    assert.equal(a.alert.title, 'Command failed');
    assert.equal(a.alert.body, 'Aurora: a door is open.');
    assert.equal(planFor(cmd({ type: 'LOCK', status: 'FAILED', reason: 'TIMEOUT' }))[0].kind, 'skip');
    assert.equal(planFor(cmd({ type: 'LOCK', status: 'SUCCEEDED' }))[0].kind, 'skip');
  });

  test('uses the owner projection when the event has no nickname or owner', () => {
    const [a] = planFor(cmd({ type: 'UNLOCK', status: 'SUCCEEDED', nickname: undefined, ownerUserId: undefined }), { ownerUserId: 'usr-9', nickname: 'Solace' });
    assert.equal(a.alert.userId, 'usr-9');
    assert.equal(a.alert.body, 'Solace was unlocked.');
  });

  test('ServiceRequestConfirmed makes SERVICE_DUE; ServiceRequestDeclined makes none', () => {
    const [a] = planFor(envelope('ServiceRequestConfirmed', { requestId: 'sr-1', vin: VIN, ownerUserId: 'usr-1001', dmsAppointmentId: 'APT-1', date: '2026-10-15', dealerName: 'Harborview Auto Service' }));
    assert.deepEqual([a.alert.type, a.alert.severity, a.alert.title, a.alert.body], ['SERVICE_DUE', 'INFO', 'Service appointment confirmed', '2026-10-15 at Harborview Auto Service.']);
    assert.equal(planFor(envelope('ServiceRequestDeclined', { requestId: 'sr-2', vin: VIN, ownerUserId: 'usr-1001' }))[0].kind, 'skip');
  });

  test('CustomerDeleted and VehicleUnenrolled delete alerts', () => {
    assert.deepEqual(planFor(envelope('CustomerDeleted', { userId: 'usr-1' })).map((x) => x.kind), ['deleteAlertsByUser', 'deleteOwnersByUser']);
    assert.deepEqual(planFor(envelope('VehicleUnenrolled', { vin: VIN, ownerUserId: 'usr-1' })).map((x) => x.kind), ['deleteAlertsByVin', 'deleteOwner']);
    assert.equal(planFor(envelope('CustomerRegistered', { userId: 'usr-1' }))[0].kind, 'skip');
  });
});

describe('applyEvent', () => {
  test('is idempotent on eventId', async () => {
    const store = fakeStore();
    const env = cmd({ type: 'UNLOCK', status: 'SUCCEEDED' });
    assert.equal(await applyEvent(store, env), 'applied');
    assert.equal(await applyEvent(store, env), 'duplicate');
    assert.equal(store.alerts.size, 1);
    const [alert] = store.alerts.values();
    assert.match(alert.id, /^alr-[0-9a-f]{12}$/);
  });

  test('a repeat after a crash before markProcessed makes no second alert', async () => {
    const store = fakeStore();
    const env = cmd({ type: 'UNLOCK', status: 'SUCCEEDED' });
    await applyEvent(store, env);
    store.processed.clear();
    await applyEvent(store, env);
    assert.equal(store.alerts.size, 1);
  });

  test('rejects an envelope without eventId', async () => {
    assert.equal(await applyEvent(fakeStore(), { type: 'CommandCompleted' }), 'invalid');
  });

  test('CustomerDeleted removes only the alerts of that user', async () => {
    const store = fakeStore();
    await applyEvent(store, cmd({ type: 'UNLOCK', status: 'SUCCEEDED' }));
    await applyEvent(store, cmd({ type: 'UNLOCK', status: 'SUCCEEDED', ownerUserId: 'usr-2', vin: 'DLEV26XXXXXX00001' }));
    await applyEvent(store, envelope('CustomerDeleted', { userId: 'usr-1001' }));
    assert.deepEqual([...store.alerts.values()].map((a) => a.userId), ['usr-2']);
  });
});
