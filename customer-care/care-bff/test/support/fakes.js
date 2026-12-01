// Fake downstream services for the care-bff tests and for the manual dev run (scripts/dev-fakes.mjs).
// Each fake follows the internal APIs of ARCHITECTURE.md section 4 and the CRM contract of section 7.2.
// One shared in-memory "world" keeps the fakes consistent with each other.
import { randomBytes, randomInt } from 'node:crypto';
import http from 'node:http';
import { signJwt } from '../../src/jwt.js';

const now = () => new Date().toISOString();
const PACK_CHARS = '23456789abcdefghjkmnpqrstuvwxyz';
const FINAL = new Set(['SUCCEEDED', 'FAILED']);

export const SERVICE_CENTERS = [
  { id: 'sc-204', name: 'Harborview Auto Service', address: '1200 Harbor Way, Bayside, CA 94012', phone: '+1 555 0142', hours: 'Mon–Fri 07:00–18:00', distanceMi: 3.2, openNow: true },
  { id: 'sc-311', name: 'Northgate Motors Service', address: '88 Northgate Blvd, Bayside, CA 94017', phone: '+1 555 0177', hours: 'Mon–Sat 08:00–17:00', distanceMi: 7.9, openNow: true },
  { id: 'sc-415', name: 'Lakeside EV Center', address: '415 Lakeshore Dr, Bayside, CA 94020', phone: '+1 555 0119', hours: 'Mon–Fri 08:00–19:00', distanceMi: 11.4, openNow: false },
];

const problem = (status, code, title, detail) => ({
  status,
  headers: { 'content-type': 'application/problem+json' },
  body: { type: `https://drivelink.test/problems/${code.toLowerCase().replace(/_/g, '-')}`, title, status, code, detail },
});

/** The status body of the public contract (getVehicleStatus/200.default.json and 200.default-ice.json). */
export function makeStatus(v, s = {}) {
  const ev = v.powertrain !== 'ICE';
  const base = {
    vin: v.vin,
    powertrain: v.powertrain,
    updatedAt: now(),
    locked: s.locked ?? true,
    engineOn: false,
    connectivity: s.connectivity || 'ONLINE',
    climate: { on: false, tempMode: 'SET', setTempF: 72, frontDefrost: false, rearDefrost: false, heatedSteeringWheel: false, heatedSeats: 0 },
    doors: { fl: 'CLOSED', fr: 'CLOSED', rl: 'CLOSED', rr: 'CLOSED', trunk: 'CLOSED', hood: 'CLOSED' },
    windows: { fl: 'CLOSED', fr: 'CLOSED', rl: 'CLOSED', rr: 'CLOSED' },
    tires: { flPsi: 38, frPsi: 38, rlPsi: 37, rrPsi: 38, lowWarning: false, lowWheels: [] },
    odometerMi: s.odometerMi ?? 18452,
    aux12vOk: true,
  };
  if (ev) {
    Object.assign(base, {
      batteryPct: s.batteryPct ?? 72,
      rangeMi: s.rangeMi ?? 226,
      charging: s.charging || { pluggedIn: true, active: true, state: 'CHARGING', chargerType: 'AC', rateKw: 6.6, minutesToTarget: 42, targetPct: 80, energyAddedKwh: 12, costUsd: 4.8 },
    });
  } else {
    Object.assign(base, { fuelPct: s.fuelPct ?? 62, rangeMi: s.rangeMi ?? 318, oilLifePct: 41 });
  }
  return base;
}

/** Charge settings seed (getChargeSettings/200.default.json). */
export const defaultChargeSettings = () => ({
  acTargetPct: 80,
  dcTargetPct: 90,
  offPeakMode: 'OFF_PEAK_PRIORITY',
  schedules: [{ id: 'sch-1', days: ['MON', 'TUE', 'WED', 'THU', 'FRI'], startTime: '23:00', endTime: '06:00', enabled: true }],
  departure: {
    enabled: true,
    days: ['MON', 'TUE', 'WED', 'THU', 'FRI'],
    time: '07:30',
    climate: { on: true, tempMode: 'SET', setTempF: 70, frontDefrost: true, rearDefrost: false, heatedSteeringWheel: false, heatedSeats: 0 },
  },
});

export function createWorld({ jwtSecret = 'test-secret', testDataKey = 'dev-test-data-key', crmApiToken = '' } = {}) {
  return {
    jwtSecret,
    testDataKey,
    crmApiToken,
    users: new Map(),
    vehicles: new Map(),
    status: new Map(),
    commands: new Map(),
    charge: new Map(),
    serviceRequests: new Map(),
    serviceCenters: SERVICE_CENTERS.map((c) => ({ ...c })),
    alerts: [],
    crmContacts: new Map(),
    crmCases: [],
    packs: new Map(),
    requests: [],
    /** service → HTTP status to return for every call, or "timeout" (no answer). */
    fail: {},
    /** service → delay in ms before each answer. */
    delayMs: {},
    seq: 9000,
  };
}

/** Adds a customer (identity + CRM contact) to the world. */
export function addUser(world, u) {
  const user = { role: 'CUSTOMER', pin: '1234', createdAt: now(), phone: '+1 555 0100', tier: 'GOLD', ...u };
  user.crmContactId = user.crmContactId || `C-${user.userId}`;
  world.users.set(user.userId, user);
  const [firstName, ...rest] = user.name.split(' ');
  world.crmContacts.set(user.crmContactId, {
    id: user.crmContactId,
    externalId: user.userId,
    email: user.email,
    firstName,
    lastName: rest.join(' '),
    phone: user.phone,
    tier: user.tier,
    lifetimeValueUsd: user.lifetimeValueUsd ?? 0,
    marketingOptIn: user.marketingOptIn ?? true,
    createdAt: user.createdAt,
  });
  return user;
}

/** Adds a vehicle (registry, TSP state, charge settings for an EV, service requests). */
export function addVehicle(world, v, state = {}) {
  const vehicle = { year: 2026, color: 'Glacier Blue', trim: 'Limited AWD', imageKey: 'crossover-glacier-blue', ...v };
  world.vehicles.set(vehicle.vin, vehicle);
  world.status.set(vehicle.vin, makeStatus(vehicle, state));
  if (vehicle.powertrain !== 'ICE') world.charge.set(vehicle.vin, defaultChargeSettings());
  world.serviceRequests.set(vehicle.vin, []);
  return vehicle;
}

export function addCase(world, contactId, c) {
  const rec = { caseNumber: `CS-${++world.seq}`, contactId, status: 'NEW', channel: 'PHONE', createdAt: now(), description: '', ...c };
  world.crmCases.push(rec);
  return rec;
}

export function addAlert(world, a) {
  const rec = { id: `alr-${++world.seq}`, severity: 'INFO', read: false, createdAt: now(), ...a };
  world.alerts.unshift(rec);
  return rec;
}

/** The baseline pack of ARCHITECTURE.md section 6, plus the baseline agent. */
export function seedBaseline(world) {
  addUser(world, { userId: 'usr-agent-01', email: 'agent@drivelink.test', password: 'care-demo', name: 'Sam Patel', role: 'AGENT', tier: 'STANDARD' });
  const alex = addUser(world, {
    userId: 'usr-1001',
    email: 'alex.rivera@drivelink.test',
    password: 'demo-password',
    name: 'Alex Rivera',
    phone: '+1 555 0101',
    tier: 'GOLD',
    lifetimeValueUsd: 48250,
    createdAt: '2025-03-14T10:22:00Z',
  });
  addVehicle(world, { vin: 'DLEV26AURA0000101', ownerUserId: alex.userId, nickname: 'Aurora', model: 'Aurora EV', trim: 'Limited AWD · Long Range', year: 2026, color: 'Glacier Blue', powertrain: 'EV' });
  addVehicle(
    world,
    { vin: 'DLGS25SLACE000202', ownerUserId: alex.userId, nickname: 'Solace', model: 'Solace', trim: 'SEL · 2.5L', year: 2025, color: 'Ember Red', powertrain: 'ICE', imageKey: 'sedan-ember-red' },
    { odometerMi: 27310 },
  );
  world.serviceRequests.get('DLGS25SLACE000202').push({
    requestId: 'srq-8812', vin: 'DLGS25SLACE000202', status: 'CONFIRMED', serviceCenterId: 'sc-204', preferredDate: '2026-10-14', dmsAppointmentId: 'APT-558120', createdAt: '2026-10-02T17:05:00Z', channel: 'APP',
  });
  addAlert(world, { userId: alex.userId, vin: 'DLGS25SLACE000202', type: 'SERVICE_DUE', title: 'Service due soon', body: 'Solace is due for an oil change in 500 miles.', createdAt: '2026-09-30T09:00:00Z', read: true });
  addAlert(world, { userId: alex.userId, vin: 'DLEV26AURA0000101', type: 'CHARGE_COMPLETE', title: 'Charge complete', body: 'Aurora reached its 80% charge limit.', createdAt: '2026-10-02T06:12:00Z' });
  addCase(world, alex.crmContactId, { subject: 'Charging cable question', description: 'Customer asked which cable fits a 240 V outlet.', status: 'CLOSED', channel: 'PHONE', createdAt: '2026-08-21T15:40:00Z' });
  addCase(world, alex.crmContactId, { subject: 'App sign-in issue', description: 'Customer could not sign in after a password reset.', status: 'IN_PROGRESS', channel: 'EMAIL', createdAt: '2026-10-01T11:02:00Z' });
  return alex;
}

/** More customers for a realistic search result list (dev run only). */
export function seedDemo(world) {
  seedBaseline(world);
  const people = [
    ['usr-1002', 'Priya Shah', 'priya.shah@example.com', 'PLATINUM', 91200, 'EV', 'Nova', 'Aurora EV', 'DLEV26NOVA0000311'],
    ['usr-1003', 'Marcus Chen', 'marcus.chen@example.com', 'SILVER', 12900, 'ICE', 'Dash', 'Solace', 'DLGS24DASH0000412'],
    ['usr-1004', 'Elena Novak', 'elena.novak@example.com', 'GOLD', 37400, 'EV', 'Comet', 'Aurora EV', 'DLEV25COMT0000517'],
    ['usr-1005', 'Alexandra Riviera', 'a.riviera@example.com', 'BRONZE', 3100, 'EV', 'Pebble', 'Aurora EV', 'DLEV26PEBL0000618'],
  ];
  for (const [userId, name, email, tier, ltv, powertrain, nickname, model, vin] of people) {
    addUser(world, { userId, name, email, tier, lifetimeValueUsd: ltv, password: 'demo-password', createdAt: '2025-06-01T09:00:00Z' });
    addVehicle(world, { vin, ownerUserId: userId, nickname, model, powertrain, year: 2025, color: 'Graphite', trim: powertrain === 'EV' ? 'Standard Range' : 'LE · 2.0L' });
  }
}

function newPackId() {
  let id = 'pk-';
  for (let i = 0; i < 6; i++) id += PACK_CHARS[randomInt(PACK_CHARS.length)];
  return id;
}

/** The fake test-data-service: makes "agent" and "ev-owner" packs in the world (ARCHITECTURE.md section 6). */
function createPack(world, body) {
  const packId = newPackId();
  const template = body.template;
  const password = randomBytes(9).toString('base64url').slice(0, 12);
  const pin = String(randomInt(10000)).padStart(4, '0');
  const customers = [];
  const n = template === 'agent' ? 1 : Math.max(1, Number(body.customers || 1));
  for (let i = 1; i <= n; i++) {
    const userId = `usr-${randomBytes(8).toString('hex')}`;
    const email = `${packId}.u${String(i).padStart(2, '0')}@drivelink.test`;
    const isAgent = template === 'agent';
    const name = isAgent ? `Agent ${packId.slice(3).toUpperCase()}` : `Test Owner ${packId.slice(3).toUpperCase()}`;
    const user = addUser(world, { userId, email, password, pin, name, role: isAgent ? 'AGENT' : 'CUSTOMER', tier: isAgent ? 'STANDARD' : 'SILVER', dataPackId: packId });
    const vehicles = [];
    if (template === 'ev-owner') {
      const vin = `DLEV26${packId.slice(3).toUpperCase()}${String(i).padStart(5, '0')}`;
      addVehicle(world, { vin, ownerUserId: userId, nickname: 'Aurora', model: 'Aurora EV', powertrain: 'EV', dataPackId: packId });
      vehicles.push({ vin, powertrain: 'EV', nickname: 'Aurora', model: 'Aurora EV' });
    }
    customers.push({ userId, email, password, pin, name, role: user.role, crmContactId: user.crmContactId, tier: user.tier, vehicles });
  }
  const pack = { packId, template, label: body.label, status: 'READY', createdAt: now(), manifest: { packId, template, customers } };
  world.packs.set(packId, pack);
  return pack;
}

function deletePack(world, packId) {
  const pack = world.packs.get(packId);
  if (!pack) return false;
  for (const c of pack.manifest.customers) {
    for (const v of c.vehicles) {
      for (const m of [world.vehicles, world.status, world.charge, world.serviceRequests]) m.delete(v.vin);
    }
    world.users.delete(c.userId);
    world.crmContacts.delete(c.crmContactId);
    world.crmCases = world.crmCases.filter((x) => x.contactId !== c.crmContactId);
    world.alerts = world.alerts.filter((a) => a.userId !== c.userId);
  }
  pack.status = 'DELETED';
  return true;
}

const pub = (u) => ({ userId: u.userId, email: u.email, name: u.name, role: u.role, crmContactId: u.crmContactId, createdAt: u.createdAt });

/** One counted poll of a command, as vehicle-service does with the TSP: polls 1–2 PENDING, then SUCCEEDED. */
function advanceCommand(world, cmd) {
  if (FINAL.has(cmd.status)) return;
  cmd.polls += 1;
  cmd.updatedAt = now();
  if (cmd.polls <= 2) {
    cmd.status = 'PENDING';
    return;
  }
  cmd.status = cmd.fails ? 'FAILED' : 'SUCCEEDED';
  if (cmd.fails) cmd.reason = 'DOOR_OPEN';
  const v = world.vehicles.get(cmd.vin);
  if (cmd.status === 'SUCCEEDED' && cmd.type === 'UNLOCK' && v) {
    addAlert(world, { userId: v.ownerUserId, vin: cmd.vin, type: 'DOOR_UNLOCKED', title: 'Vehicle unlocked', body: `${v.nickname} was unlocked.` });
  }
}

const cmdView = ({ polls, fails, actor, ...c }) => c;

function routes(world) {
  const r = (method, pattern, handler) => ({ method, re: new RegExp(`^${pattern}$`), handler });
  return {
    identity: [
      r('POST', '/v1/auth/token', ({ body }) => {
        const u = [...world.users.values()].find((x) => x.email.toLowerCase() === String(body?.email || '').toLowerCase());
        if (!u || u.password !== body?.password) return problem(401, 'INVALID_CREDENTIALS', 'Sign-in failed', 'The email or password is not correct.');
        const accessToken = signJwt({ sub: u.userId, email: u.email, name: u.name, role: u.role }, world.jwtSecret);
        return { status: 200, body: { accessToken, expiresIn: 3600, refreshToken: `rt-${randomBytes(6).toString('hex')}` } };
      }),
      r('GET', '/internal/customers', ({ url }) => {
        const email = url.searchParams.get('email');
        const q = (url.searchParams.get('q') || '').toLowerCase();
        let list = [...world.users.values()];
        if (email) list = list.filter((u) => u.email.toLowerCase() === email.toLowerCase());
        else if (q) list = list.filter((u) => u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q));
        return { status: 200, body: list.slice(0, 25).map(pub) };
      }),
      r('GET', '/internal/customers/([^/]+)', ({ m, headers }) => {
        const u = world.users.get(decodeURIComponent(m[1]));
        if (!u) return problem(404, 'NOT_FOUND', 'Not found', 'No such customer.');
        return { status: 200, body: headers['x-caller'] === 'vehicle-service' ? { ...pub(u), pin: u.pin } : pub(u) };
      }),
    ],
    vehicle: [
      r('GET', '/internal/vehicles', ({ url }) => ({ status: 200, body: [...world.vehicles.values()].filter((v) => v.ownerUserId === url.searchParams.get('ownerUserId')) })),
      r('GET', '/internal/vehicles/([^/]+)', ({ m }) => {
        const v = world.vehicles.get(m[1]);
        return v ? { status: 200, body: v } : problem(404, 'NOT_FOUND', 'Vehicle not found', 'No vehicle with this VIN.');
      }),
      r('GET', '/internal/vehicles/([^/]+)/status', ({ m, scenario }) => {
        const s = world.status.get(m[1]);
        if (!s) return problem(404, 'NOT_FOUND', 'Vehicle not found', 'No vehicle with this VIN.');
        if (scenario === 'server-error') return problem(500, 'INTERNAL', 'Something went wrong', 'TSP error.');
        return { status: 200, body: scenario === 'vehicle-offline' ? { ...s, connectivity: 'OFFLINE' } : s };
      }),
      r('POST', '/internal/vehicles/([^/]+)/commands', ({ m, body, headers, scenario }) => {
        const vin = m[1];
        if (!world.vehicles.has(vin)) return problem(404, 'NOT_FOUND', 'Not found', 'No vehicle with this VIN.');
        if (scenario === 'vehicle-offline') return problem(409, 'VEHICLE_OFFLINE', 'Vehicle is offline', 'The vehicle has no network connection. Try again when it is in coverage.');
        const t = now();
        const cmd = { commandId: `cmd-${randomBytes(4).toString('hex')}`, vin, type: body.type, status: 'QUEUED', createdAt: t, updatedAt: t, polls: 0, fails: scenario === 'command-fails', actor: headers['x-actor'] };
        world.commands.set(cmd.commandId, cmd);
        const s = world.status.get(vin);
        if (!cmd.fails && s) {
          if (cmd.type === 'LOCK') s.locked = true;
          if (cmd.type === 'UNLOCK') s.locked = false;
          s.updatedAt = t;
        }
        return { status: 202, body: cmdView(cmd) };
      }),
      r('GET', '/internal/commands/([^/]+)', ({ m }) => {
        const cmd = world.commands.get(decodeURIComponent(m[1]));
        if (!cmd) return problem(404, 'NOT_FOUND', 'Not found', 'No such command.');
        advanceCommand(world, cmd);
        return { status: 200, body: { ...cmdView(cmd), vin: cmd.vin, actor: cmd.actor, pollCount: cmd.polls, tspCommandId: `tsp-${cmd.commandId.slice(4)}` } };
      }),
      r('GET', '/internal/vehicles/([^/]+)/commands', ({ m, url }) => {
        const limit = Number(url.searchParams.get('limit') || 20);
        const list = [...world.commands.values()].filter((c) => c.vin === m[1]).reverse().slice(0, limit);
        return { status: 200, body: list.map((c) => ({ ...cmdView(c), actor: c.actor })) };
      }),
    ],
    charging: [
      r('GET', '/internal/vehicles/([^/]+)/charge-settings', ({ m }) => {
        const c = world.charge.get(m[1]);
        return c ? { status: 200, body: c } : problem(404, 'NOT_FOUND', 'Not supported', 'This vehicle does not support charging.');
      }),
      r('PUT', '/internal/vehicles/([^/]+)/charge-settings', ({ m, body }) => {
        if (!world.charge.has(m[1])) return problem(404, 'NOT_FOUND', 'Not supported', 'This vehicle does not support charging.');
        for (const k of ['acTargetPct', 'dcTargetPct']) {
          const x = body?.[k];
          if (!Number.isInteger(x) || x < 50 || x > 100 || x % 10) return problem(400, 'INVALID_REQUEST', 'Invalid request', `${k} must be a multiple of 10 between 50 and 100.`);
        }
        world.charge.set(m[1], body);
        const s = world.status.get(m[1]);
        if (s?.charging) s.charging.targetPct = body.acTargetPct;
        return { status: 200, body };
      }),
    ],
    // battery-insights-service is in development: this fake answers as its contract and its stand-ins do
    // (vehicle-data/contracts/battery-insights/), scenarios included.
    insights: [
      r('GET', '/internal/vehicles/([^/]+)/battery-insights', ({ m, scenario }) => {
        const vin = m[1];
        if (scenario === 'insights-unavailable') return problem(503, 'UNAVAILABLE', 'Service unavailable', 'Scenario insights-unavailable.');
        if (!/^DLEV[A-Z0-9]{13}$/.test(vin)) return problem(404, 'NOT_FOUND', 'Not found', 'No battery insights for this VIN. Only EVs have battery insights.');
        if (scenario === 'insights-not-ready') return { status: 202, body: { vin, status: 'COMPUTING', retryAfterS: 300 } };
        if (scenario === 'insights-bad-data')
          return { status: 200, body: { vin, status: 'READY', stateOfHealthPct: 112, fullChargeRangeMi: -12, rangeConfidence: null, degradationPctPerYear: -3.5, computedAt: '2019-03-01T00:00:00Z', modelVersion: 'bi-1.3.0' } };
        if (scenario === 'insights-v2-preview')
          return { status: 200, body: { vin, status: 'READY', sohPct: 94, fullChargeRangeKm: 476, rangeConfidence: 'HIGH', degradationPctPerYear: 1.8, computedAt: now(), modelVersion: 'bi-2.0.0-preview' } };
        return { status: 200, body: { vin, status: 'READY', stateOfHealthPct: 94, fullChargeRangeMi: 296, rangeConfidence: 'HIGH', degradationPctPerYear: 1.8, computedAt: world.insightsComputedAt || now(), modelVersion: 'bi-1.3.0' } };
      }),
    ],
    aftersales: [
      r('GET', '/internal/service-centers', () => ({ status: 200, body: world.serviceCenters })),
      r('GET', '/internal/vehicles/([^/]+)/service-requests', ({ m }) => ({ status: 200, body: [...(world.serviceRequests.get(m[1]) || [])].reverse() })),
      r('POST', '/internal/vehicles/([^/]+)/service-requests', ({ m, body, scenario }) => {
        const v = world.vehicles.get(m[1]);
        if (!v) return problem(404, 'NOT_FOUND', 'Not found', 'No vehicle with this VIN.');
        const dealer = world.serviceCenters.find((c) => c.id === body?.serviceCenterId);
        if (!dealer || !/^\d{4}-\d{2}-\d{2}$/.test(body?.preferredDate || '')) return problem(400, 'INVALID_REQUEST', 'Invalid request', 'serviceCenterId and preferredDate are required.');
        const declined = scenario === 'dms-no-slots';
        const rec = {
          requestId: `srq-${++world.seq}`,
          vin: v.vin,
          status: declined ? 'DECLINED' : 'CONFIRMED',
          serviceCenterId: dealer.id,
          preferredDate: body.preferredDate,
          dmsAppointmentId: declined ? null : `APT-${randomInt(100000, 999999)}`,
          createdAt: now(),
          channel: 'CARE',
          notes: body.notes,
        };
        if (!world.serviceRequests.has(v.vin)) world.serviceRequests.set(v.vin, []);
        world.serviceRequests.get(v.vin).push(rec);
        if (!declined) addAlert(world, { userId: v.ownerUserId, vin: v.vin, type: 'SERVICE_DUE', title: 'Service appointment confirmed', body: `${rec.preferredDate} at ${dealer.name}.` });
        return { status: 201, body: { requestId: rec.requestId, status: rec.status } };
      }),
    ],
    notification: [
      r('GET', '/internal/alerts', ({ url }) => {
        const userId = url.searchParams.get('userId');
        const vin = url.searchParams.get('vin');
        return { status: 200, body: world.alerts.filter((a) => (!userId || a.userId === userId) && (!vin || a.vin === vin)) };
      }),
    ],
    crm: [
      r('GET', '/crm/v2/contacts/([^/]+)', ({ m }) => {
        const c = world.crmContacts.get(decodeURIComponent(m[1]));
        return c ? { status: 200, body: c } : { status: 404, body: { message: 'Contact not found' } };
      }),
      r('GET', '/crm/v2/contacts/([^/]+)/cases', ({ m }) => {
        const id = decodeURIComponent(m[1]);
        if (!world.crmContacts.has(id)) return { status: 404, body: { message: 'Contact not found' } };
        return { status: 200, body: world.crmCases.filter((c) => c.contactId === id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
      }),
      r('POST', '/crm/v2/cases', ({ body }) => {
        if (!body?.contactId || !body?.subject) return { status: 400, body: { message: 'contactId and subject are required' } };
        const rec = addCase(world, body.contactId, { subject: body.subject, description: body.description || '', channel: body.channel, vin: body.vin });
        return { status: 201, body: { caseNumber: rec.caseNumber, contactId: rec.contactId, subject: rec.subject, status: rec.status, createdAt: rec.createdAt } };
      }),
    ],
    tds: [
      r('POST', '/qe/test-data/v1/packs', ({ body, url }) => {
        if (!['agent', 'ev-owner'].includes(body?.template)) return { status: 400, body: { code: 'INVALID_REQUEST', detail: 'This fake knows only the agent and ev-owner templates.' } };
        const pack = createPack(world, body);
        return url.searchParams.get('wait') === 'true' ? { status: 201, body: pack } : { status: 202, body: { packId: pack.packId, status: 'PROVISIONING' } };
      }),
      r('GET', '/qe/test-data/v1/packs/([^/]+)', ({ m }) => {
        const p = world.packs.get(m[1]);
        return p ? { status: 200, body: p } : { status: 404, body: { code: 'NOT_FOUND' } };
      }),
      r('DELETE', '/qe/test-data/v1/packs/([^/]+)', ({ m }) =>
        deletePack(world, m[1]) ? { status: 200, body: { packId: m[1], status: 'DELETED' } } : { status: 404, body: { code: 'NOT_FOUND' } }),
    ],
  };
}

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

function makeServer(world, service, table) {
  const sockets = new Set();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://fake');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body;
    try {
      body = raw ? JSON.parse(raw) : undefined;
    } catch {
      body = undefined;
    }
    const scenario = req.headers['x-scenario'];
    world.requests.push({ service, method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body });
    const send = ({ status, body: out, headers = {} }) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(out === undefined ? '' : JSON.stringify(out));
    };
    if (service === 'tds' && req.headers['x-test-data-key'] !== world.testDataKey) return send({ status: 403, body: { code: 'FORBIDDEN', detail: 'X-Test-Data-Key is missing or wrong.' } });
    if (service === 'crm' && world.crmApiToken && req.headers.authorization !== `Bearer ${world.crmApiToken}`) return send({ status: 401, body: { message: 'Bad CRM token' } });
    if (world.delayMs[service]) await sleep(world.delayMs[service]);
    const fail = world.fail[service];
    if (fail === 'timeout') return; // never answer; the caller must time out
    if (fail) return send({ status: fail, body: { message: `${service} is failing (fake)` } });
    if (service === 'crm' && scenario === 'crm-unavailable') return send({ status: 503, body: { message: 'CRM unavailable (scenario)' } });
    // The most specific route wins: try longer patterns first.
    const match = table
      .filter((x) => x.method === req.method)
      .map((x) => ({ x, m: url.pathname.match(x.re) }))
      .find((y) => y.m);
    if (!match) return send({ status: 404, body: { code: 'NOT_FOUND', detail: `fake ${service}: no route ${req.method} ${url.pathname}` } });
    try {
      send(await match.x.handler({ m: match.m, url, body, headers: req.headers, scenario }));
    } catch (err) {
      send({ status: 500, body: { message: err.message } });
    }
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  server.closeAll = () =>
    new Promise((resolve) => {
      for (const s of sockets) s.destroy();
      server.close(() => resolve());
    });
  return server;
}

export const FAKE_SERVICES = ['identity', 'vehicle', 'charging', 'aftersales', 'notification', 'insights', 'crm', 'tds'];

/**
 * Starts one HTTP server per fake service.
 * @param ports  service → port (0 = any free port)
 * @returns {urls, close()}  urls: service → base URL
 */
export async function startFakes(world, { ports = {}, host = '127.0.0.1' } = {}) {
  const table = routes(world);
  // Sort each route list so that a longer pattern is tried before a shorter one.
  for (const k of Object.keys(table)) table[k].sort((a, b) => b.re.source.length - a.re.source.length);
  const servers = {};
  const urls = {};
  for (const service of FAKE_SERVICES) {
    const server = makeServer(world, service, table[service]);
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(ports[service] ?? 0, host, resolve);
    });
    servers[service] = server;
    urls[service] = `http://${host}:${server.address().port}`;
  }
  return {
    urls,
    close: () => Promise.all(Object.values(servers).map((s) => s.closeAll())),
  };
}

/** care-bff settings that point at the fakes. */
export function configFor(urls, overrides = {}) {
  return {
    IDENTITY_URL: urls.identity,
    VEHICLE_URL: urls.vehicle,
    CHARGING_URL: urls.charging,
    AFTERSALES_URL: urls.aftersales,
    NOTIFICATION_URL: urls.notification,
    BATTERY_INSIGHTS_URL: urls.insights,
    CRM_BASE_URL: urls.crm,
    ...overrides,
  };
}
