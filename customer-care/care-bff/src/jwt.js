import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

const b64json = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

export class TokenError extends Error {}

/**
 * Verifies an HS256 access token of identity-service (ARCHITECTURE.md section 2.1).
 * Returns the claims. Throws TokenError when the token is bad or expired.
 */
export function verifyJwt(token, secret, { now = Math.floor(Date.now() / 1000), issuer = 'drivelink-identity', audience = 'drivelink' } = {}) {
  if (typeof token !== 'string') throw new TokenError('no token');
  const parts = token.split('.');
  if (parts.length !== 3) throw new TokenError('malformed token');
  let header;
  let claims;
  try {
    header = b64json(parts[0]);
    claims = b64json(parts[1]);
  } catch {
    throw new TokenError('malformed token');
  }
  if (header.alg !== 'HS256') throw new TokenError('unsupported algorithm');
  const expected = createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest();
  const actual = Buffer.from(parts[2], 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new TokenError('bad signature');
  if (typeof claims.exp !== 'number' || claims.exp <= now) throw new TokenError('token expired');
  if (claims.iss !== issuer) throw new TokenError('bad issuer');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(audience)) throw new TokenError('bad audience');
  if (!claims.sub) throw new TokenError('no subject');
  return claims;
}

/** Signs an HS256 token. Used by the fakes and the tests (identity-service signs the real tokens). */
export function signJwt(claims, secret, { ttlSeconds = 3600 } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const body = { iss: 'drivelink-identity', aud: 'drivelink', iat: now, exp: now + ttlSeconds, jti: randomUUID(), ...claims };
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc(body)}`;
  return `${head}.${createHmac('sha256', secret).update(head).digest('base64url')}`;
}
