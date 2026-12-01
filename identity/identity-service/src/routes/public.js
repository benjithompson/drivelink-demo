// Public mobile API operations of identity-service: createToken, refreshToken, getMe.
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { JWT_AUDIENCE, JWT_ISSUER } from '../http.js';
import { ProblemError } from '../problems.js';

// A fixed hash to compare against when the email is unknown, so that both paths take the same time.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

export function signAccessToken(user, { secret, ttlSec }) {
  return jwt.sign(
    { email: user.email, name: user.name, role: user.role, jti: randomUUID() },
    secret,
    { algorithm: 'HS256', issuer: JWT_ISSUER, audience: JWT_AUDIENCE, subject: user.userId, expiresIn: ttlSec },
  );
}

const tokenResponseSchema = {
  type: 'object',
  required: ['accessToken', 'expiresIn', 'refreshToken'],
  properties: { accessToken: { type: 'string' }, expiresIn: { type: 'integer' }, refreshToken: { type: 'string' } },
};

export default async function publicRoutes(app, { config, users, refreshStore, requireUser }) {
  const issueTokens = async (user) => ({
    accessToken: signAccessToken(user, { secret: config.jwtSecret, ttlSec: config.accessTokenTtlSec }),
    expiresIn: config.accessTokenTtlSec,
    refreshToken: await refreshStore.issue(user.userId),
  });

  app.post('/v1/auth/token', {
    schema: {
      body: {
        type: 'object',
        required: ['email', 'password'],
        properties: { email: { type: 'string', minLength: 1 }, password: { type: 'string', minLength: 1 } },
      },
      response: { 200: tokenResponseSchema },
    },
  }, async (req) => {
    const user = await users.findByEmail(req.body.email.trim());
    const ok = await bcrypt.compare(req.body.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) throw new ProblemError('INVALID_CREDENTIALS', 'The email or password is not correct.');
    return issueTokens(user);
  });

  app.post('/v1/auth/refresh', {
    schema: {
      body: { type: 'object', required: ['refreshToken'], properties: { refreshToken: { type: 'string', minLength: 1 } } },
      response: { 200: tokenResponseSchema },
    },
  }, async (req) => {
    const userId = await refreshStore.consume(req.body.refreshToken);
    const user = userId ? await users.findById(userId) : null;
    if (!user) throw new ProblemError('TOKEN_EXPIRED', 'The refresh token has expired. Sign in again.');
    return issueTokens(user);
  });

  app.get('/v1/me', {
    preHandler: requireUser,
    schema: {
      response: {
        200: {
          type: 'object',
          required: ['userId', 'name', 'email', 'units'],
          properties: {
            userId: { type: 'string' },
            name: { type: 'string' },
            email: { type: 'string' },
            units: {
              type: 'object',
              properties: { distance: { type: 'string' }, temperature: { type: 'string' } },
            },
          },
        },
      },
    },
  }, async (req) => {
    const user = await users.findById(req.user.sub);
    // The token is valid but the customer no longer exists: the session is over.
    if (!user) throw new ProblemError('TOKEN_EXPIRED', 'The account of this access token no longer exists.');
    return {
      userId: user.userId,
      name: user.name,
      email: user.email,
      units: { distance: user.units?.distance ?? 'MI', temperature: user.units?.temperature ?? 'F' },
    };
  });
}
