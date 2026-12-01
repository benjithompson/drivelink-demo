import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkInsights } from '../src/battery-insights.js';

const VIN = 'DLEV26AURA0000101';
const NOW = Date.parse('2026-11-23T12:00:00Z');
const ready = (o = {}) => ({ vin: VIN, status: 'READY', stateOfHealthPct: 94, fullChargeRangeMi: 296, rangeConfidence: 'HIGH', degradationPctPerYear: 1.8, computedAt: '2026-11-23T06:00:00Z', modelVersion: 'bi-1.3.0', ...o });

test('a valid answer passes, not stale', () => {
  const s = checkInsights(ready(), VIN, NOW);
  assert.equal(s.error, undefined);
  assert.equal(s.stale, false);
  assert.equal(s.fullChargeRangeMi, 296);
});

test('the limits of the contract are allowed', () => {
  assert.equal(checkInsights(ready({ stateOfHealthPct: 0, fullChargeRangeMi: 0, degradationPctPerYear: 0 }), VIN, NOW).error, undefined);
  assert.equal(checkInsights(ready({ stateOfHealthPct: 100, fullChargeRangeMi: 1000 }), VIN, NOW).error, undefined);
});

test('a wrong VIN, a date in the future, a string number and a non-object are rejected', () => {
  assert.deepEqual(checkInsights(ready({ vin: 'DLEV26OTHER000001' }), VIN, NOW).invalid, [`vin=DLEV26OTHER000001 (expected ${VIN})`]);
  assert.match(checkInsights(ready({ computedAt: '2027-01-01T00:00:00Z' }), VIN, NOW).invalid[0], /^computedAt=/);
  assert.deepEqual(checkInsights(ready({ stateOfHealthPct: '94' }), VIN, NOW).invalid, ['stateOfHealthPct=94 (allowed 0 to 100)']);
  assert.deepEqual(checkInsights([], VIN, NOW).invalid, ['the answer is not a JSON object']);
});

test('8 days old is stale', () => {
  assert.equal(checkInsights(ready({ computedAt: '2026-11-15T11:00:00Z' }), VIN, NOW).stale, true);
});
