// Client of the care-bff API (/care/api). The session is an HttpOnly cookie; this code never sees the token.

const BASE = new URL('api/', document.baseURI);
const SCENARIO_KEY = 'care.scenario';

export class ApiError extends Error {
  constructor(status, body, correlationId) {
    super(body?.detail || body?.title || `HTTP ${status}`);
    this.status = status;
    this.code = body?.code;
    this.title = body?.title;
    this.correlationId = body?.correlationId || correlationId;
  }
}

/** A random id. crypto.randomUUID needs a secure context; getRandomValues does not. */
export function newId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const x = [...b].map((n) => n.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/**
 * Test hook: "?scenario=<name>" in the page URL makes the console send X-Scenario on each API call
 * (ARCHITECTURE.md section 2). Only the stand-ins act on it. "?scenario=" clears it.
 */
export function initScenario() {
  const params = new URLSearchParams(location.search);
  try {
    if (params.has('scenario')) {
      const s = params.get('scenario').trim();
      if (s) sessionStorage.setItem(SCENARIO_KEY, s);
      else sessionStorage.removeItem(SCENARIO_KEY);
    }
    return sessionStorage.getItem(SCENARIO_KEY) || '';
  } catch {
    return params.get('scenario') || '';
  }
}

let scenario = '';
let onUnauthorized = () => {};

export function configureApi({ scenario: s, onUnauthorized: u }) {
  scenario = s || '';
  if (u) onUnauthorized = u;
}

/** Calls the API. Returns {data, correlationId}. Throws ApiError. */
export async function call(method, path, body, { quiet401 = false } = {}) {
  const correlationId = newId();
  const headers = { accept: 'application/json', 'x-correlation-id': correlationId };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (scenario) headers['x-scenario'] = scenario;
  let res;
  try {
    res = await fetch(new URL(path, BASE), { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, { title: 'Network error', detail: 'The Care Console cannot reach care-bff. Check the network, then try again.' }, correlationId);
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new ApiError(res.status, data, res.headers.get('x-correlation-id') || correlationId);
    if (res.status === 401 && !quiet401) onUnauthorized(err);
    throw err;
  }
  return { data, correlationId: res.headers.get('x-correlation-id') || correlationId };
}

const enc = encodeURIComponent;

export const api = {
  info: () => call('GET', 'info').then((r) => r.data),
  session: () => call('GET', 'session', undefined, { quiet401: true }).then((r) => r.data),
  signIn: (email, password) => call('POST', 'session', { email, password }, { quiet401: true }),
  signOut: () => call('DELETE', 'session', undefined, { quiet401: true }),
  search: (q) => call('GET', `customers?q=${enc(q)}`).then((r) => r.data),
  customer: (userId) => call('GET', `customers/${enc(userId)}`).then((r) => r.data),
  sendCommand: (vin, type) => call('POST', `vehicles/${enc(vin)}/commands`, { type }),
  command: (vin, commandId) => call('GET', `vehicles/${enc(vin)}/commands/${enc(commandId)}`).then((r) => r.data),
  updateChargeSettings: (vin, body) => call('PUT', `vehicles/${enc(vin)}/charge-settings`, body),
  bookService: (vin, body) => call('POST', `vehicles/${enc(vin)}/service-requests`, body),
  logCase: (userId, body) => call('POST', `customers/${enc(userId)}/cases`, body),
};
