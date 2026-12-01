// Access token check (ARCHITECTURE.md section 2.1). The gateway checks the token first;
// the service checks it again (defense in depth) and uses `sub` as the user id.
import jwt from 'jsonwebtoken';
import { problems } from './problems.js';

export const TOKEN_ISSUER = 'drivelink-identity';
export const TOKEN_AUDIENCE = 'drivelink';

export function verifyBearer(authorization, secret) {
  const match = /^Bearer\s+(\S+)$/i.exec(authorization ?? '');
  if (!match) throw problems.tokenExpired('The access token is missing.');
  let claims;
  try {
    claims = jwt.verify(match[1], secret, {
      algorithms: ['HS256'],
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
    });
  } catch (err) {
    throw problems.tokenExpired(
      err.name === 'TokenExpiredError' ? 'The access token has expired.' : 'The access token is not valid.',
    );
  }
  if (typeof claims.sub !== 'string' || claims.sub === '') throw problems.tokenExpired('The access token has no subject.');
  return { userId: claims.sub, role: claims.role, email: claims.email, name: claims.name };
}

/** Makes a token like identity-service does. Used by tests and local demos only. */
export function mintToken(secret, { sub, email = 'test@drivelink.test', name = 'Test User', role = 'CUSTOMER', expiresIn = 3600 }) {
  return jwt.sign({ email, name, role }, secret, {
    algorithm: 'HS256',
    issuer: TOKEN_ISSUER,
    audience: TOKEN_AUDIENCE,
    subject: sub,
    expiresIn,
    jwtid: crypto.randomUUID(),
  });
}
