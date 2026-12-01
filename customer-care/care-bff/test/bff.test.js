import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { buildApp, SESSION_COOKIE } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { signJwt } from '../src/jwt.js';
import { addUser, configFor, createWorld, seedBaseline, startFakes } from './support/fakes.js';

const SECRET = 'test-jwt-secret';
const CRM_TOKEN = 'test-crm-token';
const EV = 'DLEV26AURA0000101';
const ICE = 'DLGS25SLACE000202';

async function setup({ partTimeoutMs = 300 } = {}) {
  const world = createWorld({ jwtSecret: SECRET, crmApiToken: CRM_TOKEN });
  seedBaseline(world);
  addUser(world, { userId: 'usr-cust-9', email: 'casey@drivelink.test', password: 'pw-customer', name: 'Casey Customer' });
  const fakes = await startFakes(world);
  const lines = [];
  const config = loadConfig({ JWT_SECRET: SECRET, CRM_API_TOKEN: CRM_TOKEN, PART_TIMEOUT_MS: String(partTimeoutMs), ENV_NAME: 'test-env', ...configFor(fakes.urls) });
  const app = await buildApp(config, { log: (f) => lines.push(f) });
  return { world, fakes, app, lines, config };
}

async function signIn(app, email = 'agent@drivelink.test', password = 'care-demo') {
  const res = await app.inject({ method: 'POST', url: '/care/api/session', payload: { email, password } });
  assert.equal(res.statusCode, 200, res.body);
  const c = res.cookies.find((x) => x.name === SESSION_COOKIE);
  return `${SESSION_COOKIE}=${c.value}`;
}

const reqs = (world, service, method, pathPart) => world.requests.filter((r) => r.service === service && r.method === method && r.path.includes(pathPart));

describe('care-bff', () => {
  let env;
  let cookie;
  before(async () => {
    env = await setup();
    cookie = await signIn(env.app);
  });
  after(async () => {
    await env.app.close();
    await env.fakes.close();
  });
  beforeEach(() => {
    env.world.fail = {};
    env.world.delayMs = {};
    env.world.requests.length = 0;
  });

  describe('health and static files', () => {
    test('GET /healthz returns UP', async () => {
      const res = await env.app.inject('/healthz');
      assert.equal(res.statusCode, 200);
      assert.deepEqual({ ...res.json(), version: 'x' }, { status: 'UP', service: 'care-bff', version: 'x', dependencies: {} });
    });

    test('GET /care/ serves the Care Console', async () => {
      const res = await env.app.inject('/care/');
      assert.equal(res.statusCode, 200);
      assert.match(res.headers['content-type'], /text\/html/);
      assert.match(res.body, /Care Console/);
      assert.match(res.headers['content-security-policy'], /default-src 'self'/);
    });

    test('GET /care redirects to /care/', async () => {
      const res = await env.app.inject('/care');
      assert.equal(res.statusCode, 302);
      assert.equal(res.headers.location, '/care/');
    });

    test('GET /care/api/info names the environment without a session', async () => {
      const res = await env.app.inject('/care/api/info');
      assert.equal(res.statusCode, 200);
      assert.equal(res.json().environment, 'test-env');
    });

    test('an unknown API path is a 404 problem', async () => {
      const res = await env.app.inject({ url: '/care/api/nothing', headers: { cookie } });
      assert.equal(res.statusCode, 404);
      assert.equal(res.headers['content-type'], 'application/problem+json; charset=utf-8');
      assert.equal(res.json().code, 'NOT_FOUND');
    });
  });

  describe('session', () => {
    test('an agent signs in and gets a signed HttpOnly SameSite=Lax cookie on path /care', async () => {
      const res = await env.app.inject({ method: 'POST', url: '/care/api/session', payload: { email: 'agent@drivelink.test', password: 'care-demo' } });
      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.json().agent, { userId: 'usr-agent-01', name: 'Sam Patel', email: 'agent@drivelink.test', role: 'AGENT' });
      const header = [].concat(res.headers['set-cookie']).find((h) => h.startsWith(`${SESSION_COOKIE}=`));
      assert.match(header, /HttpOnly/);
      assert.match(header, /SameSite=Lax/);
      assert.match(header, /Path=\/care(;|$)/);
      assert.match(header, /Max-Age=\d+/);
      // Signed value: "<token>.<signature>"; the token alone is not accepted.
      const value = res.cookies.find((c) => c.name === SESSION_COOKIE).value;
      assert.equal(value.split('.').length, 4);
    });

    test('a customer cannot sign in (403) and gets no cookie', async () => {
      const res = await env.app.inject({ method: 'POST', url: '/care/api/session', payload: { email: 'alex.rivera@drivelink.test', password: 'demo-password' } });
      assert.equal(res.statusCode, 403);
      assert.equal(res.json().code, 'FORBIDDEN');
      assert.equal(res.headers['set-cookie'], undefined);
    });

    test('a wrong password is 401 INVALID_CREDENTIALS', async () => {
      const res = await env.app.inject({ method: 'POST', url: '/care/api/session', payload: { email: 'agent@drivelink.test', password: 'nope' } });
      assert.equal(res.statusCode, 401);
      assert.equal(res.json().code, 'INVALID_CREDENTIALS');
    });

    test('a token that care-bff cannot verify is refused (502)', async () => {
      const world = env.world;
      const realSecret = world.jwtSecret;
      world.jwtSecret = 'another-secret';
      try {
        const res = await env.app.inject({ method: 'POST', url: '/care/api/session', payload: { email: 'agent@drivelink.test', password: 'care-demo' } });
        assert.equal(res.statusCode, 502);
        assert.equal(res.headers['set-cookie'], undefined);
      } finally {
        world.jwtSecret = realSecret;
      }
    });

    test('the API needs a session (401 TOKEN_EXPIRED)', async () => {
      const res = await env.app.inject('/care/api/customers?q=alex');
      assert.equal(res.statusCode, 401);
      assert.equal(res.json().code, 'TOKEN_EXPIRED');
    });

    test('a cookie without a valid signature is refused', async () => {
      const token = signJwt({ sub: 'usr-agent-01', role: 'AGENT', name: 'X', email: 'x@y.z' }, SECRET);
      const res = await env.app.inject({ url: '/care/api/session', headers: { cookie: `${SESSION_COOKIE}=${token}.forged` } });
      assert.equal(res.statusCode, 401);
    });

    test('GET /care/api/session returns the agent; DELETE clears the cookie', async () => {
      const me = await env.app.inject({ url: '/care/api/session', headers: { cookie } });
      assert.equal(me.statusCode, 200);
      assert.equal(me.json().agent.name, 'Sam Patel');
      const out = await env.app.inject({ method: 'DELETE', url: '/care/api/session', headers: { cookie } });
      assert.equal(out.statusCode, 204);
      assert.match([].concat(out.headers['set-cookie'])[0], /care_session=;/);
    });

    test('a JSON body is required (a text/plain form post is refused)', async () => {
      const res = await env.app.inject({ method: 'POST', url: `/care/api/customers/usr-1001/cases`, headers: { cookie, 'content-type': 'text/plain' }, payload: 'subject=x' });
      assert.equal(res.statusCode, 400);
    });
  });

  describe('search', () => {
    test('by email uses the exact email search of identity', async () => {
      const res = await env.app.inject({ url: '/care/api/customers?q=alex.rivera@drivelink.test', headers: { cookie } });
      assert.equal(res.statusCode, 200);
      const body = res.json();
      assert.equal(body.matchType, 'EMAIL');
      assert.deepEqual(body.customers.map((c) => c.userId), ['usr-1001']);
      assert.equal(reqs(env.world, 'identity', 'GET', '/internal/customers')[0].query.email, 'alex.rivera@drivelink.test');
    });

    test('by VIN finds the owner through vehicle-service', async () => {
      const res = await env.app.inject({ url: `/care/api/customers?q=${EV.toLowerCase()}`, headers: { cookie } });
      const body = res.json();
      assert.equal(body.matchType, 'VIN');
      assert.equal(body.customers[0].userId, 'usr-1001');
      assert.equal(body.customers[0].matchedVin, EV);
      assert.equal(reqs(env.world, 'vehicle', 'GET', `/internal/vehicles/${EV}`).length, 1);
    });

    test('an unknown VIN gives an empty list', async () => {
      const res = await env.app.inject({ url: '/care/api/customers?q=DLEV26ZZZZZZ00001', headers: { cookie } });
      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.json().customers, []);
    });

    test('by name uses the text search', async () => {
      const res = await env.app.inject({ url: '/care/api/customers?q=rivera', headers: { cookie } });
      assert.equal(res.json().matchType, 'TEXT');
      assert.equal(reqs(env.world, 'identity', 'GET', '/internal/customers')[0].query.q, 'rivera');
    });

    test('a 1-character query is 400', async () => {
      const res = await env.app.inject({ url: '/care/api/customers?q=a', headers: { cookie } });
      assert.equal(res.statusCode, 400);
      assert.equal(res.json().code, 'INVALID_REQUEST');
    });
  });

  describe('Customer 360', () => {
    test('aggregates all parts', async () => {
      const res = await env.app.inject({ url: '/care/api/customers/usr-1001', headers: { cookie } });
      assert.equal(res.statusCode, 200);
      const c = res.json();
      assert.equal(c.partial, false);
      assert.equal(c.customer.name, 'Alex Rivera');
      assert.equal(c.customer.pin, undefined);
      assert.equal(c.crmContact.tier, 'GOLD');
      assert.equal(c.crmContact.lifetimeValueUsd, 48250);
      assert.equal(c.crmCases.length, 2);
      assert.equal(c.alerts.length, 2);
      assert.equal(c.serviceCenters.length, 3);
      const ev = c.vehicles.find((v) => v.vin === EV);
      const ice = c.vehicles.find((v) => v.vin === ICE);
      assert.equal(ev.status.locked, true);
      assert.equal(ev.chargeSettings.acTargetPct, 80);
      assert.equal(ice.chargeSettings, null, 'an ICE car has no charge settings');
      assert.equal(ice.serviceRequests[0].status, 'CONFIRMED');
      assert.equal(reqs(env.world, 'charging', 'GET', ICE).length, 0, 'care-bff does not ask charging-service about an ICE car');
      assert.equal(ev.batteryInsights.status, 'READY');
      assert.equal(ev.batteryInsights.stateOfHealthPct, 94);
      assert.equal(ev.batteryInsights.fullChargeRangeMi, 296);
      assert.equal(ev.batteryInsights.stale, false);
      assert.equal(ice.batteryInsights, null, 'an ICE car has no battery insights');
      assert.equal(reqs(env.world, 'insights', 'GET', ICE).length, 0, 'care-bff does not ask battery-insights-service about an ICE car');
    });

    test('sends X-Caller, X-Actor, X-Correlation-Id and X-Scenario to every downstream', async () => {
      const res = await env.app.inject({ url: '/care/api/customers/usr-1001', headers: { cookie, 'x-correlation-id': 'corr-360', 'x-scenario': 'slow-vehicle' } });
      assert.equal(res.headers['x-correlation-id'], 'corr-360');
      const services = new Set(env.world.requests.map((r) => r.service));
      assert.deepEqual([...services].sort(), ['aftersales', 'charging', 'crm', 'identity', 'insights', 'notification', 'vehicle']);
      for (const r of env.world.requests) {
        assert.equal(r.headers['x-correlation-id'], 'corr-360', `${r.service} ${r.path}`);
        assert.equal(r.headers['x-scenario'], 'slow-vehicle', `${r.service} ${r.path}`);
        if (r.service === 'crm') assert.equal(r.headers.authorization, `Bearer ${CRM_TOKEN}`);
        else {
          assert.equal(r.headers['x-caller'], 'care-bff');
          assert.equal(r.headers['x-actor'], 'usr-agent-01');
        }
      }
    });

    test('CRM down: the CRM slots carry an error, the other parts are present', async () => {
      env.world.fail.crm = 503;
      const res = await env.app.inject({ url: '/care/api/customers/usr-1001', headers: { cookie } });
      assert.equal(res.statusCode, 200);
      const c = res.json();
      assert.equal(c.partial, true);
      assert.deepEqual(c.crmContact, { error: 'CRM unavailable (HTTP 503)', status: 503 });
      assert.deepEqual(c.crmCases, { error: 'CRM unavailable (HTTP 503)', status: 503 });
      assert.equal(c.customer.name, 'Alex Rivera');
      assert.equal(c.vehicles.length, 2);
    });

    test('scenario crm-unavailable from the browser reaches the CRM stand-in', async () => {
      const res = await env.app.inject({ url: '/care/api/customers/usr-1001', headers: { cookie, 'x-scenario': 'crm-unavailable' } });
      assert.equal(res.json().crmContact.error, 'CRM unavailable (HTTP 503)');
    });

    test('a slow part times out after PART_TIMEOUT_MS; the answer still comes', async () => {
      env.world.fail.notification = 'timeout';
      const t0 = Date.now();
      const res = await env.app.inject({ url: '/care/api/customers/usr-1001', headers: { cookie } });
      const ms = Date.now() - t0;
      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.json().alerts, { error: 'Alerts unavailable (timeout after 300 ms)' });
      assert.ok(ms < 1500, `took ${ms} ms`);
      assert.equal(res.json().customer.name, 'Alex Rivera');
    });

    test('vehicle-service down: the vehicles slot carries an error', async () => {
      env.world.fail.vehicle = 500;
      const c = (await env.app.inject({ url: '/care/api/customers/usr-1001', headers: { cookie } })).json();
      assert.deepEqual(c.vehicles, { error: 'Vehicles unavailable (HTTP 500)', status: 500 });
      assert.equal(c.crmContact.tier, 'GOLD');
    });

    test('one failed per-vehicle part does not hide the car', async () => {
      env.world.fail.charging = 500;
      const c = (await env.app.inject({ url: '/care/api/customers/usr-1001', headers: { cookie } })).json();
      const ev = c.vehicles.find((v) => v.vin === EV);
      assert.equal(ev.chargeSettings.error, 'Charge settings unavailable (HTTP 500)');
      assert.equal(ev.status.locked, true);
      assert.equal(c.partial, true);
    });

    test('identity down: the profile slot has an error, the CRM id rule still finds the contact', async () => {
      env.world.fail.identity = 500;
      const c = (await env.app.inject({ url: '/care/api/customers/usr-1001', headers: { cookie } })).json();
      assert.equal(c.customer.error, 'Customer profile unavailable (HTTP 500)');
      assert.equal(c.crmContact.id, 'C-usr-1001');
    });

    describe('battery insights (internal dependency in development)', () => {
      const evOf = async (headers = {}) => {
        const res = await env.app.inject({ url: '/care/api/customers/usr-1001', headers: { cookie, ...headers } });
        assert.equal(res.statusCode, 200);
        const c = res.json();
        return { c, ev: c.vehicles.find((v) => v.vin === EV) };
      };

      test('insights-unavailable: only the battery card has an error', async () => {
        const { c, ev } = await evOf({ 'x-scenario': 'insights-unavailable' });
        assert.deepEqual(ev.batteryInsights, { error: 'Battery insights unavailable (HTTP 503)', status: 503 });
        assert.equal(ev.status.locked, true);
        assert.equal(c.partial, true);
      });

      test('a slow service times out after PART_TIMEOUT_MS; the page still comes', async () => {
        env.world.delayMs.insights = 1000;
        const t0 = Date.now();
        const { ev } = await evOf();
        const ms = Date.now() - t0;
        assert.deepEqual(ev.batteryInsights, { error: 'Battery insights unavailable (timeout after 300 ms)' });
        assert.ok(ms < 900, `took ${ms} ms`);
      });

      test('insights-not-ready: the slot says COMPUTING, which is not an error', async () => {
        const { c, ev } = await evOf({ 'x-scenario': 'insights-not-ready' });
        assert.deepEqual(ev.batteryInsights, { status: 'COMPUTING', retryAfterS: 300 });
        assert.equal(c.partial, false);
      });

      test('insights-bad-data: care-bff rejects the values and names each one', async () => {
        const { c, ev } = await evOf({ 'x-scenario': 'insights-bad-data' });
        assert.equal(ev.batteryInsights.stateOfHealthPct, undefined, 'no value of a rejected answer reaches the console');
        assert.equal(ev.batteryInsights.fullChargeRangeMi, undefined);
        assert.deepEqual(ev.batteryInsights.invalid, [
          'stateOfHealthPct=112 (allowed 0 to 100)',
          'fullChargeRangeMi=-12 (allowed 0 to 1000)',
          'rangeConfidence=null (allowed LOW, MEDIUM, HIGH)',
          'degradationPctPerYear=-3.5 (allowed 0 to 100)',
        ]);
        assert.match(ev.batteryInsights.error, /^Battery insights rejected \(invalid data: stateOfHealthPct=112/);
        assert.equal(c.partial, true);
        assert.ok(env.lines.some((l) => l.msg === 'battery insights rejected' && l.vin === EV));
      });

      test('insights-v2-preview: a renamed field is a contract break, not a blank card', async () => {
        const { ev } = await evOf({ 'x-scenario': 'insights-v2-preview' });
        assert.deepEqual(ev.batteryInsights.invalid, ['stateOfHealthPct missing', 'fullChargeRangeMi missing']);
      });

      test('values older than 7 days are shown, marked stale', async () => {
        env.world.insightsComputedAt = '2026-01-01T00:00:00Z';
        try {
          const { ev } = await evOf();
          assert.equal(ev.batteryInsights.stateOfHealthPct, 94);
          assert.equal(ev.batteryInsights.stale, true);
        } finally {
          delete env.world.insightsComputedAt;
        }
      });
    });

    test('an unknown customer is 404', async () => {
      const res = await env.app.inject({ url: '/care/api/customers/usr-nobody', headers: { cookie } });
      assert.equal(res.statusCode, 404);
      assert.equal(res.json().code, 'NOT_FOUND');
    });
  });

  describe('agent actions', () => {
    test('UNLOCK: agent command with X-Actor, then a CRM case note with channel CARE', async () => {
      const res = await env.app.inject({ method: 'POST', url: `/care/api/vehicles/${EV}/commands`, headers: { cookie, 'x-correlation-id': 'corr-cmd' }, payload: { type: 'UNLOCK' } });
      assert.equal(res.statusCode, 202);
      const { command, caseNote } = res.json();
      assert.equal(command.status, 'QUEUED');
      assert.match(caseNote.caseNumber, /^CS-\d+$/);
      const [cmdReq] = reqs(env.world, 'vehicle', 'POST', '/commands');
      assert.deepEqual(cmdReq.body, { type: 'UNLOCK' });
      assert.equal(cmdReq.headers['x-actor'], 'usr-agent-01');
      assert.equal(cmdReq.headers['x-caller'], 'care-bff');
      assert.equal(cmdReq.headers['x-correlation-id'], 'corr-cmd');
      const [note] = reqs(env.world, 'crm', 'POST', '/crm/v2/cases');
      assert.equal(note.body.channel, 'CARE');
      assert.equal(note.body.contactId, 'C-usr-1001');
      assert.equal(note.body.vin, EV);
      assert.match(note.body.description, /Sam Patel/);
    });

    test('command polling reaches SUCCEEDED', async () => {
      const { command } = (await env.app.inject({ method: 'POST', url: `/care/api/vehicles/${EV}/commands`, headers: { cookie }, payload: { type: 'LOCK' } })).json();
      const seen = [];
      for (let i = 0; i < 5; i++) {
        const r = await env.app.inject({ url: `/care/api/vehicles/${EV}/commands/${command.commandId}`, headers: { cookie } });
        assert.equal(r.statusCode, 200);
        seen.push(r.json().status);
        if (r.json().status === 'SUCCEEDED') break;
      }
      assert.deepEqual(seen, ['PENDING', 'PENDING', 'SUCCEEDED']);
      const polls = reqs(env.world, 'vehicle', 'GET', `/internal/commands/${command.commandId}`);
      assert.equal(polls.length, 3, 'care-bff polls vehicle GET /internal/commands/{commandId}');
      assert.equal(polls[0].headers['x-actor'], 'usr-agent-01');
    });

    test('command polling: a command of another car is 404; internal fields are not returned', async () => {
      const { command } = (await env.app.inject({ method: 'POST', url: `/care/api/vehicles/${EV}/commands`, headers: { cookie }, payload: { type: 'LOCK' } })).json();
      const other = await env.app.inject({ url: `/care/api/vehicles/${ICE}/commands/${command.commandId}`, headers: { cookie } });
      assert.equal(other.statusCode, 404);
      const own = (await env.app.inject({ url: `/care/api/vehicles/${EV}/commands/${command.commandId}`, headers: { cookie } })).json();
      assert.equal(own.tspCommandId, undefined);
      assert.equal(own.pollCount, undefined);
      const unknown = await env.app.inject({ url: `/care/api/vehicles/${EV}/commands/cmd-nothing`, headers: { cookie } });
      assert.equal(unknown.statusCode, 404);
    });

    test('vehicle offline: the command is 409 VEHICLE_OFFLINE and no case note is written', async () => {
      const res = await env.app.inject({ method: 'POST', url: `/care/api/vehicles/${EV}/commands`, headers: { cookie, 'x-scenario': 'vehicle-offline' }, payload: { type: 'UNLOCK' } });
      assert.equal(res.statusCode, 409);
      assert.equal(res.json().code, 'VEHICLE_OFFLINE');
      assert.equal(reqs(env.world, 'crm', 'POST', '/cases').length, 0);
    });

    test('CRM down: the command still succeeds and the answer says the note failed', async () => {
      env.world.fail.crm = 503;
      const res = await env.app.inject({ method: 'POST', url: `/care/api/vehicles/${EV}/commands`, headers: { cookie }, payload: { type: 'LOCK' } });
      assert.equal(res.statusCode, 202);
      assert.equal(res.json().caseNote.error, 'CRM case note not written (HTTP 503)');
    });

    test('an unknown command type is 400', async () => {
      const res = await env.app.inject({ method: 'POST', url: `/care/api/vehicles/${EV}/commands`, headers: { cookie }, payload: { type: 'SELF_DESTRUCT' } });
      assert.equal(res.statusCode, 400);
    });

    test('charge limits: merged with the current settings, sent to charging, then a case note', async () => {
      const res = await env.app.inject({ method: 'PUT', url: `/care/api/vehicles/${EV}/charge-settings`, headers: { cookie }, payload: { acTargetPct: 70 } });
      assert.equal(res.statusCode, 200, res.body);
      const { chargeSettings, caseNote } = res.json();
      assert.equal(chargeSettings.acTargetPct, 70);
      assert.equal(chargeSettings.dcTargetPct, 90);
      assert.equal(chargeSettings.schedules.length, 1);
      const [put] = reqs(env.world, 'charging', 'PUT', EV);
      assert.equal(put.headers['x-actor'], 'usr-agent-01');
      assert.match(caseNote.caseNumber, /^CS-/);
      const [note] = reqs(env.world, 'crm', 'POST', '/cases');
      assert.match(note.body.description, /AC 80 % to 70 %/);
      const again = (await env.app.inject({ url: '/care/api/customers/usr-1001', headers: { cookie } })).json();
      assert.equal(again.vehicles.find((v) => v.vin === EV).chargeSettings.acTargetPct, 70);
    });

    test('charge limits: 75 is refused (multiple of 10)', async () => {
      const res = await env.app.inject({ method: 'PUT', url: `/care/api/vehicles/${EV}/charge-settings`, headers: { cookie }, payload: { acTargetPct: 75 } });
      assert.equal(res.statusCode, 400);
      assert.equal(reqs(env.world, 'charging', 'PUT', EV).length, 0);
    });

    test('charge limits of an ICE car: 404', async () => {
      const res = await env.app.inject({ method: 'PUT', url: `/care/api/vehicles/${ICE}/charge-settings`, headers: { cookie }, payload: { acTargetPct: 70 } });
      assert.equal(res.statusCode, 404);
    });

    test('book service: aftersales internal API with X-Actor; CONFIRMED', async () => {
      const res = await env.app.inject({
        method: 'POST',
        url: `/care/api/vehicles/${EV}/service-requests`,
        headers: { cookie },
        payload: { serviceCenterId: 'sc-415', preferredDate: '2026-12-01', notes: 'Rattle in the rear door.' },
      });
      assert.equal(res.statusCode, 201);
      assert.equal(res.json().status, 'CONFIRMED');
      const [r] = reqs(env.world, 'aftersales', 'POST', '/service-requests');
      assert.equal(r.headers['x-actor'], 'usr-agent-01');
      assert.equal(r.body.serviceCenterId, 'sc-415');
    });

    test('book service: a bad date is 400', async () => {
      const res = await env.app.inject({ method: 'POST', url: `/care/api/vehicles/${EV}/service-requests`, headers: { cookie }, payload: { serviceCenterId: 'sc-415', preferredDate: '01/12/2026' } });
      assert.equal(res.statusCode, 400);
    });

    test('log a case: CRM POST /crm/v2/cases with channel CARE', async () => {
      const res = await env.app.inject({ method: 'POST', url: '/care/api/customers/usr-1001/cases', headers: { cookie }, payload: { subject: 'Billing question', description: 'Asked about the invoice.', vin: EV } });
      assert.equal(res.statusCode, 201);
      assert.equal(res.json().status, 'NEW');
      const [r] = reqs(env.world, 'crm', 'POST', '/cases');
      assert.deepEqual(r.body, { contactId: 'C-usr-1001', subject: 'Billing question', description: 'Asked about the invoice.', channel: 'CARE', vin: EV });
    });

    test('log a case: CRM down is a 502 problem', async () => {
      env.world.fail.crm = 503;
      const res = await env.app.inject({ method: 'POST', url: '/care/api/customers/usr-1001/cases', headers: { cookie }, payload: { subject: 'x' } });
      assert.equal(res.statusCode, 502);
      assert.equal(res.headers['content-type'], 'application/problem+json; charset=utf-8');
    });
  });

  describe('logs', () => {
    test('one JSON line per request with ts, level, service, correlationId, method, path, status, ms', async () => {
      env.lines.length = 0;
      await env.app.inject({ url: '/care/api/customers?q=alex.rivera@drivelink.test', headers: { cookie, 'x-correlation-id': 'corr-log' } });
      const line = env.lines.find((l) => l.correlationId === 'corr-log' && l.status);
      for (const k of ['ts', 'level', 'service', 'correlationId', 'method', 'path', 'status', 'ms']) assert.ok(k in line, k);
      assert.equal(line.path, '/care/api/customers', 'the query (it can hold an email) is not logged');
      assert.equal(line.service, 'care-bff');
    });
  });
});
