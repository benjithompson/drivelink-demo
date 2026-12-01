import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import jwt from 'jsonwebtoken';
import { mintToken, verifyBearer } from '../../src/auth.js';
import { createMemoryCache } from '../../src/cache.js';
import { createHttpClient } from '../../src/http-client.js';
import { checkPin, pinDigest } from '../../src/identity.js';
import { UpstreamError } from '../../src/problems.js';
import { createTspClient, VehicleOfflineError } from '../../src/tsp.js';

const SECRET = 'unit-secret';

test('auth: a valid token gives the user id', () => {
  const token = mintToken(SECRET, { sub: 'usr-1001' });
  assert.equal(verifyBearer(`Bearer ${token}`, SECRET).userId, 'usr-1001');
});

test('auth: missing, wrong secret, wrong audience, wrong issuer, expired and none-alg tokens give 401 TOKEN_EXPIRED', () => {
  const bad = [
    undefined,
    'Basic abc',
    `Bearer ${mintToken('other', { sub: 'u' })}`,
    `Bearer ${jwt.sign({}, SECRET, { algorithm: 'HS256', issuer: 'drivelink-identity', audience: 'other', subject: 'u' })}`,
    `Bearer ${jwt.sign({}, SECRET, { algorithm: 'HS256', issuer: 'someone', audience: 'drivelink', subject: 'u' })}`,
    `Bearer ${mintToken(SECRET, { sub: 'u', expiresIn: -10 })}`,
    `Bearer ${jwt.sign({ sub: 'u', iss: 'drivelink-identity', aud: 'drivelink' }, null, { algorithm: 'none' })}`,
    `Bearer ${jwt.sign({}, SECRET, { algorithm: 'HS256', issuer: 'drivelink-identity', audience: 'drivelink' })}`,
  ];
  for (const header of bad) {
    assert.throws(() => verifyBearer(header, SECRET), (err) => err.status === 401 && err.code === 'TOKEN_EXPIRED', String(header));
  }
});

// A small HTTP server that answers from a script of handlers, one per request.
let server;
let baseUrl;
let script = [];
const seen = [];
before(async () => {
  server = createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, headers: req.headers });
    const handler = script.shift() ?? ((_, r) => r.writeHead(500).end());
    handler(req, res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});
const json = (status, body) => (_, res) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
};

test('http client: GET retries once after a 5xx answer', async () => {
  script = [json(503, {}), json(200, { ok: true })];
  seen.length = 0;
  const http = createHttpClient({ name: 'x', baseUrl, timeoutMs: 1000 });
  const res = await http.request('GET', '/a');
  assert.equal(res.status, 200);
  assert.equal(seen.length, 2);
});

test('http client: POST does not retry', async () => {
  script = [json(503, {}), json(200, {})];
  seen.length = 0;
  const http = createHttpClient({ name: 'x', baseUrl, timeoutMs: 1000 });
  assert.equal((await http.request('POST', '/a', { body: {} })).status, 503);
  assert.equal(seen.length, 1);
  script = [];
});

test('http client: a timeout on both GET attempts gives UpstreamError', async () => {
  script = [() => {}, () => {}]; // never answer
  seen.length = 0;
  const http = createHttpClient({ name: 'x', baseUrl, timeoutMs: 150 });
  await assert.rejects(http.request('GET', '/slow'), (err) => err instanceof UpstreamError && /timeout/.test(err.message));
  assert.equal(seen.length, 2);
});

test('TSP client: sends the API key, X-Scenario, X-Correlation-Id and X-Poll-Attempt', async () => {
  script = [json(200, { tspCommandId: 'tsp-1', status: 'PENDING' })];
  seen.length = 0;
  const tsp = createTspClient({ baseUrl, apiKey: 'k1', timeoutMs: 1000 });
  const r = await tsp.getCommand('tsp-1', 3, { correlationId: 'c-1', scenario: 'command-fails' });
  assert.equal(r.status, 'PENDING');
  assert.equal(seen[0].url, '/tsp/v1/commands/tsp-1');
  assert.equal(seen[0].headers['x-tsp-api-key'], 'k1');
  assert.equal(seen[0].headers['x-scenario'], 'command-fails');
  assert.equal(seen[0].headers['x-correlation-id'], 'c-1');
  assert.equal(seen[0].headers['x-poll-attempt'], '3');
});

test('TSP client: 409 on a command gives VehicleOfflineError', async () => {
  script = [json(409, { code: 'VEHICLE_OFFLINE' })];
  const tsp = createTspClient({ baseUrl, apiKey: 'k1', timeoutMs: 1000 });
  await assert.rejects(tsp.sendCommand('V', { type: 'LOCK' }, {}), VehicleOfflineError);
});

test('TSP client: a 404 on unenroll is not an error', async () => {
  script = [json(404, {})];
  const tsp = createTspClient({ baseUrl, apiKey: 'k1', timeoutMs: 1000 });
  await tsp.unenroll('V', {});
});

test('PIN check: caches a digest, asks identity again on a mismatch', async () => {
  const cache = createMemoryCache();
  let calls = 0;
  let pin = '1234';
  const identity = { getPin: async () => (calls++, pin) };
  const deps = { identity, cache, ttlS: 60 };
  assert.equal(await checkPin(deps, 'usr-1', '1234'), true);
  assert.equal(calls, 1);
  assert.equal(cache.pins.get('usr-1'), pinDigest('usr-1', '1234'));
  assert.notEqual(cache.pins.get('usr-1'), '1234');
  assert.equal(await checkPin(deps, 'usr-1', '1234'), true);
  assert.equal(calls, 1, 'second correct PIN comes from the cache');
  assert.equal(await checkPin(deps, 'usr-1', '9999'), false);
  assert.equal(calls, 2);
  pin = '5555'; // the customer changed the PIN
  assert.equal(await checkPin(deps, 'usr-1', '5555'), true);
  assert.equal(calls, 3);
});
