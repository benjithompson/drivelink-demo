// Composes the contract `VehicleStatus` and `Location` from the TSP state and the registry row.
// The TSP state has no doors, windows, tires, climate or charging details. Those fields take
// realistic defaults like the contract examples (StatusDefaultEv, StatusDefaultIce). When a TSP
// state does carry one of those fields, the TSP value wins.

const BATTERY_KWH = 58; // usable pack size of the default EV; gives 42 min from 72 % to 80 % at 6.6 kW
const AC_RATE_KW = 6.6;
const ENERGY_ADDED_KWH = 12;
const PRICE_USD_PER_KWH = 0.4;

const closedDoors = () => ({ fl: 'CLOSED', fr: 'CLOSED', rl: 'CLOSED', rr: 'CLOSED', trunk: 'CLOSED', hood: 'CLOSED' });
const closedWindows = () => ({ fl: 'CLOSED', fr: 'CLOSED', rl: 'CLOSED', rr: 'CLOSED' });

const DEFAULT_TIRES = {
  EV: { flPsi: 38, frPsi: 38, rlPsi: 37, rrPsi: 38 },
  ICE: { flPsi: 35, frPsi: 35, rlPsi: 34, rrPsi: 35 },
  HYBRID: { flPsi: 36, frPsi: 36, rlPsi: 35, rrPsi: 36 },
};
const LOW_TIRE_PSI = 28;

const CONNECTIVITY = new Set(['ONLINE', 'ASLEEP', 'OFFLINE']);

const hasBattery = (p) => p === 'EV' || p === 'HYBRID';
const hasFuel = (p) => p === 'ICE' || p === 'HYBRID';
const int = (v, fallback) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.round(Number(v)) : fallback);
const clampPct = (v) => Math.max(0, Math.min(100, v));

function tiresFrom(state, powertrain) {
  if (state.tires && typeof state.tires === 'object') return state.tires;
  const psi = DEFAULT_TIRES[powertrain] ?? DEFAULT_TIRES.EV;
  const lowWheels = Object.entries(psi)
    .filter(([, v]) => v < LOW_TIRE_PSI)
    .map(([k]) => k.replace('Psi', ''));
  return { ...psi, lowWarning: lowWheels.length > 0, lowWheels };
}

export function chargingFrom(state, batteryPct) {
  if (state.charging && typeof state.charging === 'object') return state.charging;
  const targetPct = int(state.acTargetPct, 80);
  if (state.pluggedIn === false) return { pluggedIn: false, active: false, state: 'NOT_PLUGGED' };
  if (batteryPct >= targetPct) {
    return { pluggedIn: true, active: false, state: 'COMPLETE', chargerType: 'AC', targetPct, energyAddedKwh: ENERGY_ADDED_KWH, costUsd: round2(ENERGY_ADDED_KWH * PRICE_USD_PER_KWH) };
  }
  const minutesToTarget = Math.round((((targetPct - batteryPct) / 100) * BATTERY_KWH * 60) / AC_RATE_KW);
  return {
    pluggedIn: true,
    active: true,
    state: 'CHARGING',
    chargerType: 'AC',
    rateKw: AC_RATE_KW,
    minutesToTarget,
    targetPct,
    energyAddedKwh: ENERGY_ADDED_KWH,
    costUsd: round2(ENERGY_ADDED_KWH * PRICE_USD_PER_KWH),
  };
}

const round2 = (n) => Math.round(n * 100) / 100;

export function composeStatus(vehicle, state, now = new Date()) {
  const powertrain = vehicle.powertrain;
  const engineOn = Boolean(state.engineOn);
  const status = {
    vin: vehicle.vin,
    powertrain,
    updatedAt: state.capturedAt ?? now.toISOString(),
    locked: state.locked === undefined ? true : Boolean(state.locked),
    engineOn,
    connectivity: CONNECTIVITY.has(state.connectivity) ? state.connectivity : 'ONLINE',
    climate:
      state.climate && typeof state.climate === 'object'
        ? state.climate
        : {
            on: engineOn,
            tempMode: 'SET',
            setTempF: powertrain === 'EV' ? 72 : 70,
            frontDefrost: false,
            rearDefrost: false,
            heatedSteeringWheel: false,
            heatedSeats: 0,
          },
    doors: state.doors && typeof state.doors === 'object' ? state.doors : closedDoors(),
    windows: state.windows && typeof state.windows === 'object' ? state.windows : closedWindows(),
  };
  if (hasFuel(powertrain)) status.fuelPct = clampPct(int(state.fuelPct, 62));
  if (hasBattery(powertrain)) status.batteryPct = clampPct(int(state.batteryPct, 72));
  status.rangeMi = Math.max(0, int(state.rangeMi, hasBattery(powertrain) ? 226 : 318));
  if (hasBattery(powertrain)) status.charging = chargingFrom(state, status.batteryPct);
  status.tires = tiresFrom(state, powertrain);
  status.odometerMi = Math.max(0, int(state.odometerMi, 0));
  if (hasFuel(powertrain)) status.oilLifePct = clampPct(int(state.oilLifePct, 41));
  status.aux12vOk = state.aux12vOk === undefined ? true : Boolean(state.aux12vOk);
  return status;
}

// Fictional addresses of the contract examples (getVehicleLocation default and default-ice).
const PLACE_EV = { address: '120 Marina Way, Harbor District', locality: 'Harbor District' };
const PLACE_ICE = { address: '455 Cypress Avenue, Old Town', locality: 'Old Town' };

export function composeLocation(vehicle, state, now = new Date()) {
  const place = vehicle.powertrain === 'ICE' ? PLACE_ICE : PLACE_EV;
  return {
    lat: Number(state.lat),
    lon: Number(state.lon),
    accuracyM: int(state.accuracyM, vehicle.powertrain === 'ICE' ? 12 : 8),
    address: state.address ?? place.address,
    locality: state.locality ?? place.locality,
    updatedAt: state.capturedAt ?? now.toISOString(),
  };
}
