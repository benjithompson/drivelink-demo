// Client of the Care API. Two session modes (see config.ts):
// - cookie (default): care-bff on the same origin. The session is the HttpOnly cookie care_session (path /care):
//   this code never sees it. Same origin as care-bff, so the cookie of classic also works here.
// - token: the API is on another origin (the Care API virtual service, demo with no gateway). Sign-in returns a
//   token. The console keeps it in sessionStorage for this tab and sends "Authorization: Bearer <token>".
import { readConfig } from './config';
import type { Agent, CaseNote, ChargeSettings, Command, CrmCase, Customer360, Info, SearchResult, ServiceRequest } from './types';

export const CONFIG = readConfig(typeof window === 'undefined' ? undefined : window.__CARE_CONFIG__, import.meta.env.VITE_CARE_API_BASE || '/care/api/');
export const API_BASE: string = CONFIG.apiBase;

const TOKEN_KEY = 'careNext.token';

function getToken(): string {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

function setToken(value: string): void {
  try {
    if (value) sessionStorage.setItem(TOKEN_KEY, value);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* no storage: the session lasts until the page reloads */
  }
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly title?: string;
  readonly correlationId?: string;

  constructor(status: number, body: { detail?: string; title?: string; code?: string; correlationId?: string } | null, correlationId?: string) {
    super(body?.detail || body?.title || `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.code = body?.code;
    this.title = body?.title;
    this.correlationId = body?.correlationId || correlationId;
  }
}

/** A random UUID v4. crypto.randomUUID needs a secure context; getRandomValues does not. */
export function newCorrelationId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const x = [...b].map((n) => n.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export interface Result<T> {
  data: T;
  correlationId: string;
}

interface Options {
  /** Do not call the onUnauthorized handler for a 401 (sign-in, session check). */
  quiet401?: boolean;
}

let scenario = '';
let onUnauthorized: () => void = () => {};

/** scenario: the X-Scenario value of this tab. unauthorized: called on a 401 of a session call. */
export function configureApi(opts: { scenario?: string; onUnauthorized?: () => void }): void {
  scenario = opts.scenario || '';
  if (opts.onUnauthorized) onUnauthorized = opts.onUnauthorized;
}

export async function call<T>(method: string, path: string, body?: unknown, opts: Options = {}): Promise<Result<T>> {
  const correlationId = newCorrelationId();
  const headers: Record<string, string> = { accept: 'application/json', 'x-correlation-id': correlationId };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (scenario) headers['x-scenario'] = scenario;
  const token = CONFIG.auth === 'token' ? getToken() : '';
  if (token) headers.authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: CONFIG.auth === 'token' ? 'omit' : 'same-origin',
    });
  } catch {
    throw new ApiError(0, { title: 'Network error', detail: 'The Care Console cannot reach the Care API. Check the network, then try again.' }, correlationId);
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  const cid = res.headers.get('x-correlation-id') || correlationId;
  if (!res.ok) {
    if (res.status === 401 && token) setToken('');
    const err = new ApiError(res.status, data as never, cid);
    if (res.status === 401 && !opts.quiet401) onUnauthorized();
    throw err;
  }
  return { data: data as T, correlationId: cid };
}

const enc = encodeURIComponent;

export const api = {
  info: () => call<Info>('GET', 'info').then((r) => r.data),
  session: () => call<{ agent: Agent; expiresAt: string }>('GET', 'session', undefined, { quiet401: true }).then((r) => r.data),
  signIn: (email: string, password: string) =>
    call<{ agent: Agent; expiresAt: string; token?: string }>('POST', 'session', { email, password }, { quiet401: true }).then((r) => {
      if (CONFIG.auth === 'token') setToken(r.data.token || '');
      return r;
    }),
  signOut: () => call<null>('DELETE', 'session', undefined, { quiet401: true }).finally(() => setToken('')),
  search: (q: string) => call<SearchResult>('GET', `customers?q=${enc(q)}`).then((r) => r.data),
  customer: (userId: string) => call<Customer360>('GET', `customers/${enc(userId)}`).then((r) => r.data),
  sendCommand: (vin: string, type: string) => call<{ command: Command; caseNote?: CaseNote }>('POST', `vehicles/${enc(vin)}/commands`, { type }),
  command: (vin: string, commandId: string) => call<Command>('GET', `vehicles/${enc(vin)}/commands/${enc(commandId)}`).then((r) => r.data),
  updateChargeSettings: (vin: string, body: { acTargetPct: number; dcTargetPct: number }) =>
    call<{ chargeSettings: ChargeSettings; caseNote?: CaseNote }>('PUT', `vehicles/${enc(vin)}/charge-settings`, body),
  bookService: (vin: string, body: { serviceCenterId: string; preferredDate: string; notes?: string }) => call<ServiceRequest>('POST', `vehicles/${enc(vin)}/service-requests`, body),
  logCase: (userId: string, body: { subject: string; description?: string; vin?: string }) => call<CrmCase>('POST', `customers/${enc(userId)}/cases`, body),
};

export type Api = typeof api;

/** The error text that the console shows: title, detail and correlation id. */
export function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.title ? `${err.title}: ` : ''}${err.message}${err.correlationId ? ` (correlation id ${err.correlationId})` : ''}`;
  return err instanceof Error ? err.message : String(err);
}
