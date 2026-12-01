import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapTspCommand, publicCommand, publicVehicle } from '../../src/mapping.js';
import { enrollmentBody } from '../../src/service.js';
import { generateTrips } from '../../src/trips.js';

test('trips: the count, newest first, no overlap, consistent distance', () => {
  const now = new Date('2026-10-02T18:00:00Z');
  const trips = generateTrips({ vin: 'DLEV26AURA0000101', powertrain: 'EV', count: 10, now });
  assert.equal(trips.length, 10);
  for (let i = 0; i < trips.length; i++) {
    const t = trips[i];
    assert.match(t.id, /^trp-[0-9a-f]{8}$/);
    assert.equal(t.efficiencyUnit, 'MI_PER_KWH');
    assert.ok(t.efficiency >= 3.2 && t.efficiency <= 4.4);
    assert.ok(new Date(t.endedAt) <= now);
    assert.equal((new Date(t.endedAt) - new Date(t.startedAt)) / 60000, t.durationMin);
    assert.ok(Math.abs(t.distanceMi - (t.avgMph * t.durationMin) / 60) < 0.1);
    if (i > 0) assert.ok(new Date(t.endedAt) < new Date(trips[i - 1].startedAt));
  }
});

test('trips: ICE uses MPG', () => {
  const trips = generateTrips({ vin: 'DLGS25SLACE000202', powertrain: 'ICE', count: 3 });
  assert.ok(trips.every((t) => t.efficiencyUnit === 'MPG' && t.efficiency >= 29 && t.efficiency <= 37));
});

test('trips: zero trips gives an empty list', () => {
  assert.deepEqual(generateTrips({ vin: 'X', powertrain: 'EV', count: 0 }), []);
});

test('TSP command status mapping', () => {
  assert.deepEqual(mapTspCommand({ status: 'QUEUED' }), { status: 'PENDING', reason: null });
  assert.deepEqual(mapTspCommand({ status: 'PENDING' }), { status: 'PENDING', reason: null });
  assert.deepEqual(mapTspCommand({ status: 'PENDING', reason: 'WAKING' }), { status: 'PENDING', reason: 'WAKING' });
  assert.deepEqual(mapTspCommand({ status: 'SUCCEEDED' }), { status: 'SUCCEEDED', reason: null });
  assert.deepEqual(mapTspCommand({ status: 'FAILED', reason: 'DOOR_OPEN' }), { status: 'FAILED', reason: 'DOOR_OPEN' });
  assert.deepEqual(mapTspCommand({ status: 'FAILED', reason: 'ALIENS' }), { status: 'FAILED', reason: 'UNKNOWN' });
  assert.deepEqual(mapTspCommand({ status: 'FAILED' }), { status: 'FAILED', reason: 'UNKNOWN' });
  assert.deepEqual(mapTspCommand({ status: 'SOMETHING' }), { status: 'PENDING', reason: null });
});

test('public command leaves out a null reason and uses ISO timestamps', () => {
  const c = publicCommand({ command_id: 'cmd-1', type: 'LOCK', status: 'QUEUED', reason: null, created_at: new Date('2026-10-02T17:00:00Z'), updated_at: new Date('2026-10-02T17:00:00Z') });
  assert.deepEqual(c, { commandId: 'cmd-1', type: 'LOCK', status: 'QUEUED', createdAt: '2026-10-02T17:00:00.000Z', updatedAt: '2026-10-02T17:00:00.000Z' });
});

test('public vehicle has the contract fields only', () => {
  const v = publicVehicle({ vin: 'V', nickname: 'N', model: 'M', trim: null, year: 2026, color: 'C', powertrain: 'EV', image_key: 'k', owner_user_id: 'usr-1' });
  assert.deepEqual(v, { vin: 'V', nickname: 'N', model: 'M', year: 2026, color: 'C', powertrain: 'EV', imageKey: 'k' });
});

test('enrollment defaults: EV', () => {
  assert.deepEqual(enrollmentBody({ vin: 'V', powertrain: 'EV' }), {
    vin: 'V', powertrain: 'EV', locked: true, batteryPct: 72, rangeMi: 226, fuelPct: null, odometerMi: 18452,
    lat: 47.6062, lon: -122.3321, acTargetPct: 80, dcTargetPct: 90,
  });
});

test('enrollment defaults: ICE, and initialState wins', () => {
  const b = enrollmentBody({ vin: 'V', powertrain: 'ICE', initialState: { locked: false, odometerMi: 27310 } });
  assert.equal(b.fuelPct, 62);
  assert.equal(b.batteryPct, null);
  assert.equal(b.rangeMi, 318);
  assert.equal(b.locked, false);
  assert.equal(b.odometerMi, 27310);
});
