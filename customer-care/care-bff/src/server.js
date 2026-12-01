import { buildApp, jsonLogger } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const log = jsonLogger(config.service);
if (!process.env.JWT_SECRET) log({ level: 'warn', msg: 'JWT_SECRET is not set. care-bff uses the development secret.' });

const app = await buildApp(config, { log });
await app.listen({ port: config.port, host: config.host });
log({ msg: 'care-bff started', port: config.port, environment: config.envName, version: config.version });

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    log({ msg: 'care-bff stopping', signal });
    await app.close();
    process.exit(0);
  });
}
