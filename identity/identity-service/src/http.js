// Common HTTP rules (ARCHITECTURE.md section 2): correlation id, request log, problem errors,
// token check (2.1) and the test data hook guard (2.2).
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { ProblemError, sendProblem } from './problems.js';

export const JWT_ISSUER = 'drivelink-identity';
export const JWT_AUDIENCE = 'drivelink';

export function installCommon(app, { config, logger }) {
  app.decorateRequest('correlationId', '');
  app.decorateRequest('startedAt', 0);
  app.decorateRequest('user', null);

  app.addHook('onRequest', async (req, reply) => {
    req.startedAt = performance.now();
    const incoming = req.headers['x-correlation-id'];
    req.correlationId = typeof incoming === 'string' && incoming.trim() !== '' ? incoming.trim() : randomUUID();
    reply.header('X-Correlation-Id', req.correlationId);
  });

  app.addHook('onResponse', async (req, reply) => {
    logger.info({
      correlationId: req.correlationId,
      method: req.method,
      path: req.url.split('?')[0],
      status: reply.statusCode,
      ms: Math.round((performance.now() - req.startedAt) * 10) / 10,
    });
  });

  app.setNotFoundHandler((req, reply) => sendProblem(reply, 'NOT_FOUND', `No route for ${req.method} ${req.url.split('?')[0]}.`));

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ProblemError) return sendProblem(reply, err.code, err.detail, err.status);
    if (err.validation) return sendProblem(reply, 'INVALID_REQUEST', err.message);
    // Fastify client errors (bad JSON, wrong content type, body too large).
    if (err.statusCode >= 400 && err.statusCode < 500) return sendProblem(reply, 'INVALID_REQUEST', err.message, err.statusCode);
    logger.error({ correlationId: req.correlationId, msg: 'unhandled error', error: err.message, stack: err.stack });
    return sendProblem(reply, 'INTERNAL', 'The service could not complete the request.');
  });

  // preHandler for /v1 routes that need a signed-in user.
  const requireUser = async (req) => {
    const header = req.headers.authorization ?? '';
    const match = /^Bearer\s+(.+)$/i.exec(header);
    if (!match) throw new ProblemError('TOKEN_EXPIRED', 'The access token is missing.');
    try {
      const claims = jwt.verify(match[1].trim(), config.jwtSecret, {
        algorithms: ['HS256'],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      });
      if (typeof claims.sub !== 'string' || claims.sub === '') throw new Error('no sub');
      req.user = claims;
    } catch (err) {
      const detail = err?.name === 'TokenExpiredError' ? 'The access token has expired.' : 'The access token is not valid.';
      throw new ProblemError('TOKEN_EXPIRED', detail);
    }
  };

  const testDataKeyValid = (req) => config.testDataEnabled && config.testDataKey !== '' && req.headers['x-test-data-key'] === config.testDataKey;

  // preHandler for /internal/test-data routes.
  const requireTestData = async (req) => {
    if (!config.testDataEnabled) throw new ProblemError('NOT_FOUND', 'Test data hooks are off.');
    if (!testDataKeyValid(req)) throw new ProblemError('FORBIDDEN', 'The X-Test-Data-Key header is missing or not correct.');
  };

  return { requireUser, requireTestData, testDataKeyValid };
}

// Headers for an outbound call: correlation id and the unchanged X-Scenario (ARCHITECTURE.md section 2).
export function outboundHeaders(req) {
  const headers = { 'X-Correlation-Id': req.correlationId };
  const scenario = req.headers['x-scenario'];
  if (typeof scenario === 'string' && scenario !== '') headers['X-Scenario'] = scenario;
  return headers;
}

export function dataPackIdOf(req) {
  const value = req.headers['x-data-pack-id'];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}
