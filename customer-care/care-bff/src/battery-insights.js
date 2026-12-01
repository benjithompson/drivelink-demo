// Checks the answers of battery-insights-service before the Care Console shows them.
// Contract: vehicle-data/contracts/battery-insights/openapi.yaml (version 1). The Vehicle Data team owns that
// service and it is still in development, so care-bff never trusts a value it did not check.

/** Values older than this are shown, but marked as out of date. */
export const STALE_AFTER_MS = 7 * 24 * 3600 * 1000;
const CONFIDENCE = ['LOW', 'MEDIUM', 'HIGH'];
const FUTURE_SLACK_MS = 5 * 60 * 1000;

const inRange = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const shown = (v) => (typeof v === 'string' ? v : JSON.stringify(v));

/**
 * Turns an answer of battery-insights-service into the batteryInsights slot of a vehicle.
 * - status COMPUTING: {status: "COMPUTING", retryAfterS}
 * - status READY and every value possible: the values + stale (true when computedAt is older than 7 days)
 * - anything else: an error slot that names each value that broke the contract, and `invalid` (the list)
 */
export function checkInsights(body, vin, now = Date.now()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return rejected(['the answer is not a JSON object']);
  if (body.status === 'COMPUTING') return { status: 'COMPUTING', retryAfterS: Number.isInteger(body.retryAfterS) ? body.retryAfterS : null };

  const invalid = [];
  const check = (field, ok, allowed) => {
    if (!(field in body)) invalid.push(`${field} missing`);
    else if (!ok(body[field])) invalid.push(`${field}=${shown(body[field])} (allowed ${allowed})`);
  };
  if (body.vin !== vin) invalid.push(`vin=${shown(body.vin)} (expected ${vin})`);
  check('status', (v) => v === 'READY', 'READY or COMPUTING');
  check('stateOfHealthPct', (v) => inRange(v, 0, 100), '0 to 100');
  check('fullChargeRangeMi', (v) => inRange(v, 0, 1000), '0 to 1000');
  check('rangeConfidence', (v) => CONFIDENCE.includes(v), CONFIDENCE.join(', '));
  check('degradationPctPerYear', (v) => inRange(v, 0, 100), '0 to 100');
  const computed = typeof body.computedAt === 'string' ? Date.parse(body.computedAt) : NaN;
  check('computedAt', () => Number.isFinite(computed) && computed <= now + FUTURE_SLACK_MS, 'a date-time that is not in the future');
  if (invalid.length) return rejected(invalid);

  return {
    status: 'READY',
    stateOfHealthPct: body.stateOfHealthPct,
    fullChargeRangeMi: body.fullChargeRangeMi,
    rangeConfidence: body.rangeConfidence,
    degradationPctPerYear: body.degradationPctPerYear,
    computedAt: body.computedAt,
    modelVersion: typeof body.modelVersion === 'string' ? body.modelVersion : null,
    stale: now - computed > STALE_AFTER_MS,
  };
}

function rejected(invalid) {
  return { error: `Battery insights rejected (invalid data: ${invalid.join('; ')})`, invalid };
}
