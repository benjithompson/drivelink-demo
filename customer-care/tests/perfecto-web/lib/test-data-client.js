// Small client of test-data-service (ARCHITECTURE.md section 6). A copy for this test folder:
// no shared code between teams.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

export class TestDataClient {
  /** @param {{baseUrl: string, key: string, keyHeader?: string}} opts  baseUrl: <gateway>/qe/test-data */
  constructor({ baseUrl, key, keyHeader = 'X-Test-Data-Key' }) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.headers = { [keyHeader]: key, accept: 'application/json' };
  }

  async #call(method, path, body) {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: { ...this.headers, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(75_000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`test-data-service ${method} ${path}: HTTP ${res.status} ${text.slice(0, 300)}`);
    const type = res.headers.get('content-type') || '';
    return type.includes('json') ? JSON.parse(text) : text;
  }

  /**
   * Makes a new data pack and waits until it is READY.
   * @param {string} template  for example "agent" or "ev-owner"
   */
  async createPack(template, { label = 'care-console-web-tests', ttlMinutes = 60, customers = 1, vehiclesPerCustomer = 1, tripsPerVehicle = 0 } = {}) {
    const body = { template, label, ttlMinutes, customers };
    if (template !== 'agent') Object.assign(body, { vehiclesPerCustomer, tripsPerVehicle });
    let pack = await this.#call('POST', '/v1/packs?wait=true', body);
    const deadline = Date.now() + 90_000;
    while (pack.status !== 'READY') {
      if (['FAILED', 'DELETED', 'EXPIRED'].includes(pack.status)) throw new Error(`Pack ${pack.packId} is ${pack.status}: ${JSON.stringify(pack.error || '')}`);
      if (Date.now() > deadline) throw new Error(`Pack ${pack.packId} is not READY after 90 s (status ${pack.status}).`);
      await sleep(1000);
      pack = await this.getPack(pack.packId);
    }
    return pack;
  }

  getPack(packId) {
    return this.#call('GET', `/v1/packs/${encodeURIComponent(packId)}`);
  }

  exportCsv(packId) {
    return this.#call('GET', `/v1/packs/${encodeURIComponent(packId)}/export.csv`);
  }

  deletePack(packId) {
    return this.#call('DELETE', `/v1/packs/${encodeURIComponent(packId)}`);
  }
}

/** All objects in a manifest that look like users (they have an email and a password). */
export function packUsers(pack) {
  const out = [];
  const walk = (x) => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (!x || typeof x !== 'object') return;
    if (typeof x.email === 'string' && typeof x.password === 'string') out.push(x);
    Object.values(x).forEach(walk);
  };
  walk(pack.manifest ?? pack);
  return out;
}

/** All VINs in a manifest. */
export function packVins(pack) {
  const out = new Set();
  const walk = (x) => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (!x || typeof x !== 'object') return;
    if (typeof x.vin === 'string' && VIN_RE.test(x.vin)) out.add(x.vin);
    Object.values(x).forEach(walk);
  };
  walk(pack.manifest ?? pack);
  return [...out];
}

/** Rows of export.csv: email,password,pin,userId,vin,powertrain,nickname,crmContactId,packId. */
export function parseExportCsv(csv) {
  const [head, ...lines] = String(csv).trim().split(/\r?\n/);
  const keys = head.split(',').map((k) => k.trim());
  return lines.filter(Boolean).map((l) => Object.fromEntries(l.split(',').map((v, i) => [keys[i], v.trim()])));
}

/**
 * The customer of an ev-owner pack: {email, password, userId, name?, tier?, vin}.
 * Reads the manifest; uses export.csv when the manifest has no VIN.
 */
export async function evOwnerOf(client, pack) {
  const user = packUsers(pack)[0] || {};
  let vin = packVins(pack)[0];
  let userId = user.userId;
  if (!vin || !userId) {
    const row = parseExportCsv(await client.exportCsv(pack.packId))[0] || {};
    vin = vin || row.vin;
    userId = userId || row.userId;
  }
  if (!user.email || !vin) throw new Error(`Pack ${pack.packId}: no customer email or VIN in the manifest.`);
  return { email: user.email, password: user.password, userId, name: user.name, tier: user.tier, vin };
}
