/**
 * A tiny client for test-data-service and the public mobile API of an environment, for the
 * integrated journey test. Owner of the service: Quality Engineering (ARCHITECTURE.md section 6).
 * This copy belongs to the Mobile Apps tests; it uses only the documented endpoints.
 *
 *   POST   {TEST_DATA_URL}/v1/packs?wait=true      201 {packId, status: "READY", ...}
 *   GET    {TEST_DATA_URL}/v1/packs/{id}/export.csv email,password,pin,userId,vin,powertrain,nickname,crmContactId,packId
 *   DELETE {TEST_DATA_URL}/v1/packs/{id}
 *
 * Every call sends X-Test-Data-Key. Never log the key or a pack password.
 */

export interface GatewaySettings {
  /** The gateway as this machine reaches it, without /v1. Example: http://localhost:8000. */
  gatewayUrl: string;
  /** The gateway as the device reaches it. Example: http://10.0.2.2:8000 on an emulator. */
  deviceGatewayUrl: string;
  /** Default: <gatewayUrl>/qe/test-data. */
  testDataUrl: string;
  testDataKey: string;
}

/** One car of a data pack and its owner, from export.csv. */
export interface PackCar {
  packId: string;
  email: string;
  password: string;
  pin: string;
  userId: string;
  vin: string;
  powertrain: string;
  nickname: string;
}

const trimSlash = (url: string) => url.trim().replace(/\/+$/, '');

/**
 * Settings from the environment:
 *
 *   GATEWAY_URL         required. The gateway public URL, for example https://env.example.com or http://localhost:8000.
 *   DEVICE_GATEWAY_URL  default GATEWAY_URL. For a local emulator: http://10.0.2.2:8000.
 *   TEST_DATA_URL       default <GATEWAY_URL>/qe/test-data
 *   TEST_DATA_KEY       required. The X-Test-Data-Key header value.
 */
export function gatewaySettings(): GatewaySettings {
  const gatewayUrl = trimSlash(process.env.GATEWAY_URL ?? '');
  const testDataKey = process.env.TEST_DATA_KEY ?? '';
  const missing = [!gatewayUrl && 'GATEWAY_URL', !testDataKey && 'TEST_DATA_KEY'].filter(Boolean);
  if (missing.length > 0) throw new Error(`Set ${missing.join(' and ')} in the environment.`);
  return {
    gatewayUrl,
    deviceGatewayUrl: trimSlash(process.env.DEVICE_GATEWAY_URL || gatewayUrl),
    testDataUrl: trimSlash(process.env.TEST_DATA_URL || `${gatewayUrl}/qe/test-data`),
    testDataKey,
  };
}

async function failure(what: string, res: Response): Promise<Error> {
  const text = (await res.text().catch(() => '')).slice(0, 500);
  return new Error(`${what}: HTTP ${res.status} ${text}`);
}

/** Parses export.csv. The first row is a header when it starts with "email"; else the documented column order applies. */
export function parseExport(csv: string): PackCar[] {
  const rows = csv
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '')
    .map(parseCsvLine);
  let columns = ['email', 'password', 'pin', 'userId', 'vin', 'powertrain', 'nickname', 'crmContactId', 'packId'];
  if (rows[0]?.[0]?.trim().toLowerCase() === 'email') columns = rows.shift()!.map((c) => c.trim());
  return rows.map((r) => {
    const v = Object.fromEntries(columns.map((c, i) => [c, r[i] ?? '']));
    return {
      packId: v.packId, email: v.email, password: v.password, pin: v.pin,
      userId: v.userId, vin: v.vin, powertrain: v.powertrain, nickname: v.nickname,
    };
  });
}

/** One CSV line (RFC 4180 quotes). */
function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(cell); cell = ''; }
    else cell += ch;
  }
  out.push(cell);
  return out;
}

export class TestDataClient {
  private readonly s: GatewaySettings;

  constructor(s: GatewaySettings) {
    this.s = s;
  }

  private headers(json = false): Record<string, string> {
    return { 'X-Test-Data-Key': this.s.testDataKey, ...(json ? { 'Content-Type': 'application/json' } : {}) };
  }

  /**
   * Makes a pack and waits until it is READY (the service waits up to 60 s). Returns the pack id
   * also when the pack is not ready (504), so the caller can delete it; then [ready] is false.
   */
  async createPack(template: string, label: string): Promise<{ packId?: string; ready: boolean; error?: string }> {
    const res = await fetch(`${this.s.testDataUrl}/v1/packs?wait=true`, {
      method: 'POST',
      headers: this.headers(true),
      body: JSON.stringify({ template, customers: 1, vehiclesPerCustomer: 1, tripsPerVehicle: 5, ttlMinutes: 60, label }),
      signal: AbortSignal.timeout(90_000),
    });
    const text = await res.text();
    let packId: string | undefined;
    try { packId = (JSON.parse(text) as { packId?: string }).packId; } catch { /* not JSON */ }
    if (res.status !== 201) return { packId, ready: false, error: `Create pack: HTTP ${res.status} ${text.slice(0, 500)}` };
    return { packId, ready: true };
  }

  /** The cars of a pack (export.csv). */
  async cars(packId: string): Promise<PackCar[]> {
    const res = await fetch(`${this.s.testDataUrl}/v1/packs/${encodeURIComponent(packId)}/export.csv`, {
      headers: this.headers(),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw await failure('Pack export', res);
    return parseExport(await res.text());
  }

  /** Teardown in all services and upstreams. */
  async deletePack(packId: string): Promise<number> {
    const res = await fetch(`${this.s.testDataUrl}/v1/packs/${encodeURIComponent(packId)}`, {
      method: 'DELETE',
      headers: this.headers(),
      signal: AbortSignal.timeout(90_000),
    });
    await res.text().catch(() => '');
    return res.status;
  }
}

/** The public mobile API (/v1) through the gateway, as a customer. */
export class PublicApi {
  private readonly base: string;
  private token = '';

  constructor(gatewayUrl: string) {
    this.base = `${gatewayUrl}/v1`;
  }

  /** createToken. */
  async signIn(email: string, password: string): Promise<void> {
    const res = await fetch(`${this.base}/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw await failure('Sign in over the public API', res);
    this.token = ((await res.json()) as { accessToken: string }).accessToken;
  }

  /** getVehicleStatus. */
  async status(vin: string): Promise<{ vin: string; locked: boolean } & Record<string, unknown>> {
    const res = await fetch(`${this.base}/vehicles/${encodeURIComponent(vin)}/status`, {
      headers: { Authorization: `Bearer ${this.token}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw await failure(`GET /v1/vehicles/${vin}/status`, res);
    return (await res.json()) as { vin: string; locked: boolean };
  }
}
