// Small JSON HTTP client: timeout on every call, one retry on GET calls.
import { UpstreamError } from './problems.js';

const RETRYABLE_STATUS = new Set([500, 502, 503, 504]);

export function createHttpClient({ name, baseUrl, timeoutMs = 5000, headers: fixedHeaders = {}, logger, fetchImpl = fetch }) {
  async function once(method, path, { body, headers }) {
    const res = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers: {
        accept: 'application/json',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...fixedHeaders,
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let json;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
    }
    return { status: res.status, body: json, text };
  }

  /**
   * Sends one request. Network errors and timeouts become UpstreamError.
   * GET requests get one retry after a network error, a timeout or a 5xx answer.
   */
  async function request(method, path, { body, headers = {} } = {}) {
    const attempts = method === 'GET' ? 2 : 1;
    let last;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const started = Date.now();
      try {
        const res = await once(method, path, { body, headers });
        logger?.debug({ msg: 'outbound', target: name, method, path, status: res.status, ms: Date.now() - started, attempt, correlationId: headers['x-correlation-id'] });
        if (attempt < attempts && RETRYABLE_STATUS.has(res.status)) {
          last = res;
          continue;
        }
        return res;
      } catch (err) {
        const reason = err.name === 'TimeoutError' ? `timeout after ${timeoutMs} ms` : err.message;
        logger?.warn({ msg: 'outbound call failed', target: name, method, path, attempt, error: reason, correlationId: headers['x-correlation-id'] });
        last = new UpstreamError(name, `${name} did not answer (${reason}).`);
      }
    }
    if (last instanceof Error) throw last;
    return last;
  }

  return { request };
}
