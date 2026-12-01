import { Problem } from './problem.js';

/** A failed call to a downstream service or upstream. */
export class DownstreamError extends Error {
  constructor(service, { status, code, detail, timeout = false, cause } = {}) {
    super(`${service}: ${timeout ? 'timeout' : status ? `HTTP ${status}` : 'unreachable'}${detail ? ` (${detail})` : ''}`, { cause });
    this.service = service;
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.timeout = timeout;
  }

  /** Short reason for a partial-failure slot, for example "HTTP 503" or "timeout after 3000 ms". */
  reason(timeoutMs) {
    if (this.timeout) return `timeout after ${timeoutMs} ms`;
    if (this.status) return `HTTP ${this.status}`;
    return 'unreachable';
  }

  /** Maps the failure to the problem that care-bff returns to the Care Console. */
  toProblem() {
    if (this.timeout) return new Problem(504, 'INTERNAL', `${this.service} did not answer in time.`);
    if (!this.status) return new Problem(502, 'INTERNAL', `${this.service} is not reachable.`);
    if ([400, 404, 409, 422].includes(this.status)) {
      const code = this.code || (this.status === 404 ? 'NOT_FOUND' : this.status === 409 ? 'COMMAND_CONFLICT' : 'INVALID_REQUEST');
      return new Problem(this.status === 422 ? 400 : this.status, code, this.detail || `${this.service} refused the request.`);
    }
    return new Problem(502, 'INTERNAL', `${this.service} failed with HTTP ${this.status}.`);
  }
}

/**
 * Makes a JSON client for one downstream service.
 * Every call sends X-Correlation-Id and X-Scenario (ARCHITECTURE.md section 2).
 * Internal calls also send X-Caller: care-bff and X-Actor: <agent userId> (section 2.1).
 */
export function createClient({ service, baseUrl, timeoutMs, headers: fixedHeaders = {}, internal = true, fetchImpl = fetch }) {
  return async function call(ctx, method, path, { body, query, timeout = timeoutMs } = {}) {
    const url = new URL(baseUrl + path);
    for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
    const headers = { accept: 'application/json', 'x-correlation-id': ctx.correlationId, ...fixedHeaders };
    if (ctx.scenario) headers['x-scenario'] = ctx.scenario;
    if (internal) {
      headers['x-caller'] = 'care-bff';
      if (ctx.actor) headers['x-actor'] = ctx.actor;
    }
    if (body !== undefined) headers['content-type'] = 'application/json';
    let res;
    try {
      res = await fetchImpl(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      });
    } catch (err) {
      const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
      throw new DownstreamError(service, { timeout: isTimeout, cause: err });
    }
    const text = await res.text().catch(() => '');
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    if (!res.ok) {
      throw new DownstreamError(service, {
        status: res.status,
        code: data && typeof data === 'object' ? data.code : undefined,
        detail: data && typeof data === 'object' ? data.detail || data.message : undefined,
      });
    }
    return data;
  };
}

/** Makes the clients of all services that care-bff calls. */
export function createDownstreams(config, fetchImpl = fetch) {
  const make = (service, baseUrl, opts = {}) =>
    createClient({ service, baseUrl, timeoutMs: config.writeTimeoutMs, fetchImpl, ...opts });
  return {
    identity: make('identity-service', config.identityUrl),
    vehicle: make('vehicle-service', config.vehicleUrl),
    charging: make('charging-service', config.chargingUrl),
    aftersales: make('aftersales-service', config.aftersalesUrl),
    notification: make('notification-service', config.notificationUrl),
    insights: make('battery-insights-service', config.batteryInsightsUrl),
    crm: make('CRM', config.crmBaseUrl, {
      internal: false,
      headers: config.crmApiToken ? { authorization: `Bearer ${config.crmApiToken}` } : {},
    }),
  };
}
