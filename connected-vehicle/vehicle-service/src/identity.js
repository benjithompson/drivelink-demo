// Customer PIN lookup at identity-service (ARCHITECTURE.md section 4, identity-service).
import { createHash } from 'node:crypto';
import { createHttpClient } from './http-client.js';
import { UpstreamError } from './problems.js';

export class CustomerNotFoundError extends Error {}

export function createIdentityClient({ baseUrl, timeoutMs, logger, fetchImpl }) {
  const http = createHttpClient({
    name: 'identity-service',
    baseUrl,
    timeoutMs,
    headers: { 'x-caller': 'vehicle-service' },
    logger,
    fetchImpl,
  });

  return {
    /** Returns the 4-digit PIN of the customer, or throws CustomerNotFoundError. */
    async getPin(userId, ctx = {}) {
      const headers = ctx.correlationId ? { 'x-correlation-id': ctx.correlationId } : {};
      const res = await http.request('GET', `/internal/customers/${encodeURIComponent(userId)}`, { headers });
      if (res.status === 404) throw new CustomerNotFoundError(`identity-service has no customer ${userId}.`);
      if (res.status !== 200 || !res.body) {
        throw new UpstreamError('identity-service', `identity-service answered ${res.status} to the customer lookup.`, { status: res.status });
      }
      if (typeof res.body.pin !== 'string' && typeof res.body.pin !== 'number') {
        throw new UpstreamError('identity-service', 'identity-service sent no PIN for the customer.');
      }
      return String(res.body.pin);
    },
  };
}

/** The PIN cache keeps a hash, never the PIN itself. */
export function pinDigest(userId, pin) {
  return createHash('sha256').update(`${userId}:${pin}`).digest('hex');
}

/**
 * Checks the PIN. It uses the cached digest first. On a mismatch it asks identity-service again,
 * because the customer can have changed the PIN since the cache entry was made.
 */
export async function checkPin({ identity, cache, ttlS }, userId, pin, ctx) {
  const given = pinDigest(userId, pin);
  const cached = await cache.getPinDigest(userId);
  if (cached && cached === given) return true;
  const actual = await identity.getPin(userId, ctx);
  const digest = pinDigest(userId, actual);
  await cache.setPinDigest(userId, digest, ttlS);
  return digest === given;
}
