import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composeLocation, composeStatus } from '../../src/status.js';

const ev = { vin: 'DLEV26AURA0000101', powertrain: 'EV' };
const ice = { vin: 'DLGS25SLACE000202', powertrain: 'ICE' };

// Copy of the contract example StatusDefaultEv (getVehicleStatus/200.default.json).
const STATUS_DEFAULT_EV = {
  vin: 'DLEV26AURA0000101',
  powertrain: 'EV',
  updatedAt: '2026-10-02T16:58:00Z',
  locked: true,
  engineOn: false,
  connectivity: 'ONLINE',
  climate: { on: false, tempMode: 'SET', setTempF: 72, frontDefrost: false, rearDefrost: false, heatedSteeringWheel: false, heatedSeats: 0 },
  doors: { fl: 'CLOSED', fr: 'CLOSED', rl: 'CLOSED', rr: 'CLOSED', trunk: 'CLOSED', hood: 'CLOSED' },
  windows: { fl: 'CLOSED', fr: 'CLOSED', rl: 'CLOSED', rr: 'CLOSED' },
  batteryPct: 72,
  rangeMi: 226,
  charging: { pluggedIn: true, active: true, state: 'CHARGING', chargerType: 'AC', rateKw: 6.6, minutesToTarget: 42, targetPct: 80, energyAddedKwh: 12, costUsd: 4.8 },
  tires: { flPsi: 38, frPsi: 38, rlPsi: 37, rrPsi: 38, lowWarning: false, lowWheels: [] },
  odometerMi: 18452,
  aux12vOk: true,
};

// Copy of the contract example StatusDefaultIce (getVehicleStatus/200.default-ice.json).
const STATUS_DEFAULT_ICE = {
  vin: 'DLGS25SLACE000202',
  powertrain: 'ICE',
  updatedAt: '2026-10-02T16:40:00Z',
  locked: true,
  engineOn: false,
  connectivity: 'ONLINE',
  climate: { on: false, tempMode: 'SET', setTempF: 70, frontDefrost: false, rearDefrost: false, heatedSteeringWheel: false, heatedSeats: 0 },
  doors: { fl: 'CLOSED', fr: 'CLOSED', rl: 'CLOSED', rr: 'CLOSED', trunk: 'CLOSED', hood: 'CLOSED' },
  windows: { fl: 'CLOSED', fr: 'CLOSED', rl: 'CLOSED', rr: 'CLOSED' },
  fuelPct: 62,
  rangeMi: 318,
  tires: { flPsi: 35, frPsi: 35, rlPsi: 34, rrPsi: 35, lowWarning: false, lowWheels: [] },
  odometerMi: 27310,
  oilLifePct: 41,
  aux12vOk: true,
};

const tspEv = {
  vin: ev.vin, powertrain: 'EV', locked: true, engineOn: false, connectivity: 'ONLINE', batteryPct: 72, rangeMi: 226,
  fuelPct: null, odometerMi: 18452, acTargetPct: 80, dcTargetPct: 90, lat: 47.6062, lon: -122.3321, capturedAt: '2026-10-02T16:58:00Z',
};
const tspIce = {
  vin: ice.vin, powertrain: 'ICE', locked: true, engineOn: false, connectivity: 'ONLINE', batteryPct: null, rangeMi: 318,
  fuelPct: 62, odometerMi: 27310, lat: 47.62, lon: -122.35, capturedAt: '2026-10-02T16:40:00Z',
};

test('EV status from the TSP state equals the contract default example', () => {
  assert.deepEqual(composeStatus(ev, tspEv), STATUS_DEFAULT_EV);
});

test('ICE status has fuel fields, oil life and no battery or charging', () => {
  assert.deepEqual(composeStatus(ice, tspIce), STATUS_DEFAULT_ICE);
});

test('connectivity and lock state come from the TSP', () => {
  const s = composeStatus(ev, { ...tspEv, connectivity: 'OFFLINE', locked: false, engineOn: true });
  assert.equal(s.connectivity, 'OFFLINE');
  assert.equal(s.locked, false);
  assert.equal(s.engineOn, true);
  assert.equal(s.climate.on, true);
});

test('an unknown connectivity value becomes ONLINE', () => {
  assert.equal(composeStatus(ev, { ...tspEv, connectivity: 'WEIRD' }).connectivity, 'ONLINE');
});

test('charging is COMPLETE when the battery is at the target', () => {
  const s = composeStatus(ev, { ...tspEv, batteryPct: 80 });
  assert.equal(s.charging.state, 'COMPLETE');
  assert.equal(s.charging.active, false);
});

test('TSP values for doors and tires win over the defaults', () => {
  const tires = { flPsi: 38, frPsi: 38, rlPsi: 24, rrPsi: 38, lowWarning: true, lowWheels: ['rl'] };
  const doors = { fl: 'CLOSED', fr: 'CLOSED', rl: 'OPEN', rr: 'CLOSED', trunk: 'CLOSED', hood: 'CLOSED' };
  const s = composeStatus(ev, { ...tspEv, tires, doors });
  assert.deepEqual(s.tires, tires);
  assert.deepEqual(s.doors, doors);
});

test('HYBRID status has battery and fuel fields', () => {
  const s = composeStatus({ vin: ev.vin, powertrain: 'HYBRID' }, { ...tspEv, fuelPct: 50 });
  assert.equal(s.fuelPct, 50);
  assert.equal(s.batteryPct, 72);
  assert.ok(s.charging);
});

test('location uses the TSP position and the example addresses', () => {
  assert.deepEqual(composeLocation(ev, tspEv), {
    lat: 47.6062, lon: -122.3321, accuracyM: 8, address: '120 Marina Way, Harbor District', locality: 'Harbor District', updatedAt: '2026-10-02T16:58:00Z',
  });
  const l = composeLocation(ice, tspIce);
  assert.equal(l.locality, 'Old Town');
  assert.equal(l.accuracyM, 12);
});
