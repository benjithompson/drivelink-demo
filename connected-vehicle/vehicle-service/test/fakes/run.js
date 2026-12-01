// Starts the fake TSP and the fake identity-service for a local run.
// Usage: node test/fakes/run.js [tspPort=17291] [identityPort=17292]
// Customers: FAKE_CUSTOMERS='{"usr-1001":{"pin":"1234"}}' (default: usr-1001 with PIN 1234).
// TSP API key: TSP_API_KEY (default test-tsp-key).
import { createFakeIdentity } from './identity.js';
import { createFakeTsp } from './tsp.js';

const tspPort = Number(process.argv[2] ?? 17291);
const identityPort = Number(process.argv[3] ?? 17292);
const customers = JSON.parse(process.env.FAKE_CUSTOMERS ?? '{"usr-1001":{"pin":"1234","name":"Alex Rivera"}}');

const tsp = createFakeTsp({ apiKey: process.env.TSP_API_KEY ?? 'test-tsp-key' });
const identity = createFakeIdentity(customers);
console.log(JSON.stringify({ msg: 'fake TSP listening', url: await tsp.listen(tspPort) }));
console.log(JSON.stringify({ msg: 'fake identity-service listening', url: await identity.listen(identityPort) }));

const stop = async () => {
  await Promise.all([tsp.close(), identity.close()]);
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
