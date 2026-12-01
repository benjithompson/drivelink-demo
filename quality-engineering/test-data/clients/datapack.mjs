// Data pack client for tests. Copy this file into your test project. Node 22+ (global fetch), no dependencies.
//
//   import * as datapack from './datapack.mjs';
//   const manifest = await datapack.create('ev-owner', { label: 'care-console run 17' });
//   const { email, password, pin, vehicles } = manifest.customers[0];
//   ...
//   await datapack.remove(manifest.packId);
//
//   await datapack.withPack('agent', {}, async (agentPack) => { ... });   // deletes the pack at the end
//
// Settings (environment variables):
//   TDM_URL        API base, default http://localhost:8000/qe/test-data/v1 (the gateway of the environment)
//   TEST_DATA_KEY  default dev-test-data-key
//
// Command line:
//   node datapack.mjs create ev-owner [customers]
//   node datapack.mjs csv <packId>
//   node datapack.mjs delete <packId>
//
// Owner: Quality Engineering. See quality-engineering/test-data/README.md.

import { randomUUID } from 'node:crypto';

const DEFAULT_URL = 'http://localhost:8000/qe/test-data/v1';

export class DataPackError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

function base(opts = {}) {
  return (opts.baseUrl || process.env.TDM_URL || DEFAULT_URL).replace(/\/+$/, '');
}

async function request(method, url, opts = {}, body, raw = false) {
  const res = await fetch(url, {
    method,
    headers: {
      'X-Test-Data-Key': opts.key || process.env.TEST_DATA_KEY || 'dev-test-data-key',
      'X-Correlation-Id': `datapack-${randomUUID()}`,
      Accept: raw ? 'text/csv' : 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(90_000),
  });
  const text = await res.text();
  if (!res.ok) {
    let parsed = text;
    try { parsed = JSON.parse(text); } catch { /* keep text */ }
    throw new DataPackError(`${method} ${url} -> ${res.status}: ${parsed?.detail ?? text}`, res.status, parsed);
  }
  if (raw) return text;
  return text ? JSON.parse(text) : null;
}

export function get(packId, opts = {}) {
  return request('GET', `${base(opts)}/packs/${packId}`, opts);
}

/** Ask for a new pack and wait until it is READY. Resolves to the manifest. */
export async function create(template = 'ev-owner', opts = {}) {
  const body = { template };
  for (const name of ['customers', 'vehiclesPerCustomer', 'tripsPerVehicle', 'ttlMinutes', 'label']) {
    if (opts[name] !== undefined) body[name] = opts[name];
  }
  const { packId } = await request('POST', `${base(opts)}/packs`, opts, body);
  const deadline = Date.now() + (opts.timeoutMs ?? 300_000);
  for (;;) {
    const manifest = await get(packId, opts);
    if (manifest.status === 'READY') return manifest;
    if (manifest.status !== 'PROVISIONING') {
      throw new DataPackError(`pack ${packId} is ${manifest.status}: ${manifest.error}`, undefined, manifest);
    }
    if (Date.now() > deadline) throw new DataPackError(`pack ${packId} is not READY in time`, undefined, manifest);
    await new Promise((r) => setTimeout(r, opts.pollMs ?? 1000));
  }
}

/** Teardown in all services and upstreams. ("delete" is a reserved word, so the name is "remove".) */
export function remove(packId, opts = {}) {
  return request('DELETE', `${base(opts)}/packs/${packId}`, opts);
}

/** One row per vehicle: email,password,pin,userId,vin,powertrain,nickname,crmContactId,packId. */
export function exportCsv(packId, opts = {}) {
  return request('GET', `${base(opts)}/packs/${packId}/export.csv`, opts, undefined, true);
}

/** Create a pack, run fn(manifest), delete the pack at the end (also when fn throws). */
export async function withPack(template, opts, fn) {
  const manifest = await create(template, opts);
  try {
    return await fn(manifest);
  } finally {
    await remove(manifest.packId, opts).catch((e) => console.error(`datapack: teardown failed: ${e.message}`));
  }
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const [cmd, arg, extra] = process.argv.slice(2);
  try {
    if (cmd === 'create') {
      const manifest = await create(arg || 'ev-owner', extra ? { customers: Number(extra) } : {});
      console.log(JSON.stringify(manifest, null, 2));
    } else if (cmd === 'csv') {
      process.stdout.write(await exportCsv(arg));
    } else if (cmd === 'delete') {
      console.log(JSON.stringify(await remove(arg), null, 2));
    } else if (cmd === 'get') {
      console.log(JSON.stringify(await get(arg), null, 2));
    } else {
      console.error('usage: node datapack.mjs create <template> [customers] | get|csv|delete <packId>');
      process.exit(2);
    }
  } catch (e) {
    console.error(`datapack: ${e.message}`);
    process.exit(1);
  }
}
