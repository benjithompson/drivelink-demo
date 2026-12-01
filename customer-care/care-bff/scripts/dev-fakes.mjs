#!/usr/bin/env node
// Manual dev run of the Care Console without the other services.
// Starts fake downstream services with demo data on host ports 17491-17497, a control port on 17499,
// and care-bff on host port 17106. Open http://localhost:17106/care/ and sign in as
// agent@drivelink.test / care-demo.
//
//   node scripts/dev-fakes.mjs            fakes + care-bff
//   node scripts/dev-fakes.mjs --no-bff   fakes only
//
// Control port (dev only):
//   curl -X POST localhost:17499/fail -d '{"crm":503}'   make the fake CRM fail (also "timeout")
//   curl -X POST localhost:17499/fail -d '{}'            stop all failures
//   curl localhost:17499/requests                        the last 50 downstream requests
import http from 'node:http';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { configFor, createWorld, seedDemo, startFakes } from '../test/support/fakes.js';

const PORTS = { identity: 17491, vehicle: 17492, charging: 17493, aftersales: 17494, notification: 17495, crm: 17496, tds: 17497 };
const CONTROL_PORT = 17499;
const BFF_PORT = Number(process.env.BFF_PORT || 17106);
const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-change-me';
const TEST_DATA_KEY = process.env.TEST_DATA_KEY || 'dev-test-data-key';
const CRM_API_TOKEN = process.env.CRM_API_TOKEN || 'dev-crm-token';

const world = createWorld({ jwtSecret: JWT_SECRET, testDataKey: TEST_DATA_KEY, crmApiToken: CRM_API_TOKEN });
seedDemo(world);
const fakes = await startFakes(world, { ports: PORTS, host: '127.0.0.1' });

const control = http.createServer(async (req, res) => {
  let raw = '';
  for await (const c of req) raw += c;
  res.setHeader('content-type', 'application/json');
  if (req.method === 'POST' && req.url === '/fail') {
    world.fail = raw ? JSON.parse(raw) : {};
    return res.end(JSON.stringify({ fail: world.fail }));
  }
  if (req.method === 'GET' && req.url === '/requests') {
    return res.end(JSON.stringify(world.requests.slice(-50).map(({ headers, ...r }) => ({ ...r, headers: { 'x-caller': headers['x-caller'], 'x-actor': headers['x-actor'], 'x-correlation-id': headers['x-correlation-id'], 'x-scenario': headers['x-scenario'] } }))));
  }
  res.statusCode = 404;
  res.end('{}');
});
await new Promise((r) => control.listen(CONTROL_PORT, '127.0.0.1', r));

let app = null;
if (!process.argv.includes('--no-bff')) {
  const config = loadConfig({
    ...process.env,
    JWT_SECRET,
    CRM_API_TOKEN,
    PORT: String(BFF_PORT),
    HOST: '127.0.0.1',
    ENV_NAME: process.env.ENV_NAME || 'dev-fakes',
    GATEWAY_PUBLIC_URL: `http://localhost:${BFF_PORT}`,
    ...configFor(fakes.urls),
  });
  app = await buildApp(config);
  await app.listen({ port: BFF_PORT, host: '127.0.0.1' });
}

const lines = [
  'Fakes:',
  ...Object.entries(fakes.urls).map(([k, v]) => `  ${k.padEnd(13)} ${v}`),
  `  control       http://127.0.0.1:${CONTROL_PORT}`,
  app ? `Care Console:  http://localhost:${BFF_PORT}/care/  (agent@drivelink.test / care-demo)` : 'care-bff: not started (--no-bff)',
  `Test data:     TEST_DATA_URL=http://localhost:${PORTS.tds}/qe/test-data TEST_DATA_KEY=${TEST_DATA_KEY}`,
];
process.stderr.write(`${lines.join('\n')}\n`);

const stop = async () => {
  await app?.close();
  await fakes.close();
  control.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
