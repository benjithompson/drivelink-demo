// Synthetic trips for a new car. Values are in the ranges of the listTrips contract examples.
import { randomBytes } from 'node:crypto';

/** Small seeded PRNG (mulberry32), so the same VIN gives the same trip shapes. */
export function seededRandom(seedText) {
  let h = 1779033703 ^ seedText.length;
  for (let i = 0; i < seedText.length; i++) {
    h = Math.imul(h ^ seedText.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const EFFICIENCY = {
  EV: { unit: 'MI_PER_KWH', min: 3.2, max: 4.4 },
  ICE: { unit: 'MPG', min: 29, max: 37 },
  HYBRID: { unit: 'MPG', min: 44, max: 54 },
};

const round1 = (n) => Math.round(n * 10) / 10;

/**
 * Makes `count` trips, newest first. The newest trip ends 1 to 3 hours before `now`.
 * Each earlier trip ends 4 to 30 hours before the next one starts.
 */
export function generateTrips({ vin, powertrain, count, now = new Date(), random = seededRandom(vin) }) {
  const eff = EFFICIENCY[powertrain] ?? EFFICIENCY.EV;
  const between = (min, max) => min + random() * (max - min);
  const trips = [];
  let nextStart = now.getTime() - between(1, 3) * 3600_000;
  for (let i = 0; i < count; i++) {
    const durationMin = Math.round(between(8, 50));
    const avgMph = round1(between(20, 52));
    const distanceMi = round1((avgMph * durationMin) / 60);
    const endedAt = new Date(nextStart - (i === 0 ? 0 : between(4, 30) * 3600_000));
    endedAt.setUTCSeconds(0, 0);
    const startedAt = new Date(endedAt.getTime() - durationMin * 60_000);
    trips.push({
      id: `trp-${randomBytes(4).toString('hex')}`,
      startedAt: startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
      distanceMi,
      durationMin,
      avgMph,
      efficiency: round1(between(eff.min, eff.max)),
      efficiencyUnit: eff.unit,
    });
    nextStart = startedAt.getTime();
  }
  return trips;
}
