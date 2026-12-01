import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { buildCustomer360, crmContactIdOf } from './customer360.js';
import { createDownstreams, DownstreamError } from './downstream.js';
import { TokenError, verifyJwt } from './jwt.js';
import { invalid, notFound, Problem, unauthorized } from './problem.js';
import { registerUiRouting, UI_COOKIE, uiInfo } from './ui-routing.js';

export const SESSION_COOKIE = 'care_session';
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COMMAND_TYPES = ['LOCK', 'UNLOCK', 'START', 'STOP', 'HORN_LIGHTS', 'LIGHTS', 'CHARGE_START', 'CHARGE_STOP'];
const enc = encodeURIComponent;

/** Writes one JSON line to stdout. */
export function jsonLogger(service, stream = process.stdout) {
  return (fields) => stream.write(`${JSON.stringify({ ts: new Date().toISOString(), level: 'info', service, ...fields })}\n`);
}

const vinParam = {
  type: 'object',
  required: ['vin'],
  properties: { vin: { type: 'string', pattern: '^[A-HJ-NPR-Za-hj-npr-z0-9]{17}$' } },
};
const limitPct = { type: 'integer', minimum: 50, maximum: 100, multipleOf: 10 };

/**
 * Builds the care-bff Fastify app.
 * @param {object} config  see loadConfig()
 * @param {object} [opts]  {log, fetchImpl, random} for tests
 */
export async function buildApp(config, { log: sink = jsonLogger(config.service), fetchImpl = fetch, random = Math.random } = {}) {
  const log = (fields) => sink({ ts: new Date().toISOString(), level: 'info', service: config.service, ...fields });
  const ds = createDownstreams(config, fetchImpl);
  const app = Fastify({
    logger: false,
    trustProxy: true,
    genReqId: (req) => {
      const id = req.headers['x-correlation-id'];
      return typeof id === 'string' && id.length > 0 && id.length <= 128 ? id : randomUUID();
    },
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false, allErrors: false } },
  });

  // Only JSON bodies. Together with SameSite=Lax this blocks cross-site form posts.
  app.removeContentTypeParser('text/plain');

  await app.register(fastifyCookie, { secret: config.cookieSecret });
  await app.register(fastifyStatic, {
    root: PUBLIC_DIR,
    prefix: '/care/',
    index: ['index.html'],
    cacheControl: false,
    setHeaders: (reply) => reply.header('cache-control', 'no-cache'), // @fastify/static 10 passes the Fastify reply
  });

  app.addHook('onRequest', async (request, reply) => {
    const scenario = request.headers['x-scenario'];
    request.ctx = { correlationId: request.id, scenario: typeof scenario === 'string' && scenario ? scenario : undefined };
    reply.header('x-correlation-id', request.id);
  });

  // A/B assignment of GET /care/: classic (this service) or next (care-console-next). See ui-routing.js.
  registerUiRouting(app, config, { log, random });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('content-security-policy', "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if (request.url.startsWith('/care/api/')) reply.header('cache-control', 'no-store');
    return payload;
  });

  app.addHook('onResponse', async (request, reply) => {
    log({
      level: reply.statusCode >= 500 ? 'error' : reply.statusCode >= 400 ? 'warn' : 'info',
      correlationId: request.id,
      method: request.method,
      path: request.url.split('?')[0],
      status: reply.statusCode,
      ms: Math.round(reply.elapsedTime),
    });
  });

  app.setErrorHandler((err, request, reply) => {
    let problem;
    if (err instanceof Problem) problem = err;
    else if (err instanceof DownstreamError) {
      log({ level: 'warn', correlationId: request.id, msg: 'downstream failure', error: err.message });
      problem = err.toProblem();
    } else if (err.validation) problem = invalid(`${err.validationContext || 'request'} ${err.validation[0]?.instancePath || ''} ${err.validation[0]?.message || 'is not valid'}`.replace(/\s+/g, ' ').trim());
    else if (err.statusCode && err.statusCode < 500) problem = new Problem(err.statusCode === 415 ? 400 : err.statusCode, 'INVALID_REQUEST', err.message);
    else {
      log({ level: 'error', correlationId: request.id, msg: 'unhandled error', error: err.message, stack: err.stack });
      problem = new Problem(500, 'INTERNAL', 'care-bff could not complete the request.');
    }
    reply.code(problem.status).type('application/problem+json').send(problem.body(request.id));
  });

  app.setNotFoundHandler((request, reply) => {
    const p = notFound(`No route ${request.method} ${request.url.split('?')[0]}.`);
    reply.code(404).type('application/problem+json').send(p.body(request.id));
  });

  /** Reads and checks the session cookie. Sets request.agent and the actor of downstream calls. */
  function requireAgent(request) {
    const raw = request.cookies[SESSION_COOKIE];
    if (!raw) throw unauthorized('No session. Sign in to the Care Console.');
    const { valid, value } = request.unsignCookie(raw);
    if (!valid || !value) throw unauthorized('The session cookie is not valid. Sign in again.');
    let claims;
    try {
      claims = verifyJwt(value, config.jwtSecret);
    } catch (err) {
      if (err instanceof TokenError) throw unauthorized(`The session is not valid (${err.message}). Sign in again.`);
      throw err;
    }
    if (claims.role !== 'AGENT') throw new Problem(403, 'FORBIDDEN', 'Only agents can use the Care Console.');
    request.agent = { userId: claims.sub, name: claims.name || claims.email, email: claims.email, role: claims.role, expiresAt: new Date(claims.exp * 1000).toISOString() };
    request.ctx.actor = claims.sub;
    return request.agent;
  }

  const audit = (request, action, fields) =>
    log({ level: 'info', correlationId: request.id, msg: 'agent action', action, actor: request.agent?.userId, ...fields });

  /** Finds the CRM contact of the owner of a car, then writes a case note with channel CARE. Never throws. */
  async function writeCaseNote(request, vin, subject, description) {
    try {
      const vehicle = await ds.vehicle(request.ctx, 'GET', `/internal/vehicles/${enc(vin)}`);
      const owner = await ds.identity(request.ctx, 'GET', `/internal/customers/${enc(vehicle.ownerUserId)}`).catch(() => null);
      const contactId = crmContactIdOf(owner, vehicle.ownerUserId);
      return await ds.crm(request.ctx, 'POST', '/crm/v2/cases', { body: { contactId, subject, description, channel: 'CARE', vin } });
    } catch (err) {
      log({ level: 'warn', correlationId: request.id, msg: 'case note failed', vin, error: err.message });
      const reason = err instanceof DownstreamError ? err.reason(config.writeTimeoutMs) : 'internal error';
      return { error: `CRM case note not written (${reason})` };
    }
  }

  const agentLabel = (agent) => `${agent.name} (${agent.userId})`;

  // ---- Health ---------------------------------------------------------------------------------
  app.get('/healthz', async () => ({ status: 'UP', service: config.service, version: config.version, dependencies: {} }));

  app.get('/care', (request, reply) => reply.redirect('/care/', 302));

  // ---- Public API (no session) ----------------------------------------------------------------
  app.get('/care/api/info', async (request) => ({ service: config.service, version: config.version, environment: config.envName, ...uiInfo(config, request.cookies[UI_COOKIE]) }));

  app.post(
    '/care/api/session',
    {
      schema: {
        body: {
          type: 'object',
          required: ['email', 'password'],
          properties: { email: { type: 'string', minLength: 3, maxLength: 254 }, password: { type: 'string', minLength: 1, maxLength: 256 } },
        },
      },
    },
    async (request, reply) => {
      const { email, password } = request.body;
      let token;
      try {
        token = await ds.identity(request.ctx, 'POST', '/v1/auth/token', { body: { email, password } });
      } catch (err) {
        if (err instanceof DownstreamError && (err.status === 401 || err.status === 400)) {
          throw new Problem(401, 'INVALID_CREDENTIALS', 'The email or the password is not correct.', { title: 'Sign-in failed', type: 'https://drivelink.test/problems/invalid-credentials' });
        }
        if (err instanceof DownstreamError && err.status === 429) throw new Problem(429, 'RATE_LIMITED', 'Too many sign-in attempts. Wait, then try again.', { title: 'Too many requests' });
        throw err;
      }
      let claims;
      try {
        claims = verifyJwt(token?.accessToken, config.jwtSecret);
      } catch (err) {
        log({ level: 'error', correlationId: request.id, msg: 'identity token not verified', error: err.message });
        throw new Problem(502, 'INTERNAL', 'care-bff cannot verify the token from identity-service.');
      }
      if (claims.role !== 'AGENT') {
        log({ level: 'warn', correlationId: request.id, msg: 'sign-in refused: not an agent', userId: claims.sub });
        throw new Problem(403, 'FORBIDDEN', 'Only agents can sign in to the Care Console.', { title: 'Not an agent' });
      }
      const maxAge = Math.max(1, claims.exp - Math.floor(Date.now() / 1000));
      reply.setCookie(SESSION_COOKIE, token.accessToken, {
        path: '/care',
        httpOnly: true,
        sameSite: 'lax',
        secure: config.cookieSecure,
        signed: true,
        maxAge,
      });
      const agent = { userId: claims.sub, name: claims.name || claims.email, email: claims.email, role: claims.role };
      request.agent = agent;
      audit(request, 'SIGN_IN', {});
      return { agent, expiresAt: new Date(claims.exp * 1000).toISOString(), environment: config.envName };
    },
  );

  // ---- Session API ----------------------------------------------------------------------------
  app.register(async (api) => {
    api.addHook('preHandler', async (request) => {
      requireAgent(request);
    });

    api.get('/care/api/session', async (request) => {
      const { expiresAt, ...agent } = request.agent;
      return { agent, expiresAt, environment: config.envName };
    });

    api.delete('/care/api/session', async (request, reply) => {
      audit(request, 'SIGN_OUT', {});
      reply.clearCookie(SESSION_COOKIE, { path: '/care' });
      return reply.code(204).send();
    });

    api.get(
      '/care/api/customers',
      { schema: { querystring: { type: 'object', required: ['q'], properties: { q: { type: 'string', maxLength: 254 } } } } },
      async (request) => {
        const q = request.query.q.trim();
        if (VIN_RE.test(q)) {
          const vin = q.toUpperCase();
          let vehicle;
          try {
            vehicle = await ds.vehicle(request.ctx, 'GET', `/internal/vehicles/${enc(vin)}`);
          } catch (err) {
            if (err instanceof DownstreamError && err.status === 404) return { query: q, matchType: 'VIN', customers: [] };
            throw err;
          }
          let owner;
          try {
            owner = await ds.identity(request.ctx, 'GET', `/internal/customers/${enc(vehicle.ownerUserId)}`);
          } catch (err) {
            if (err instanceof DownstreamError && err.status === 404) return { query: q, matchType: 'VIN', customers: [] };
            throw err;
          }
          const { pin, ...safe } = owner || {};
          return { query: q, matchType: 'VIN', customers: [{ ...safe, matchedVin: vin }] };
        }
        const isEmail = EMAIL_RE.test(q);
        if (!isEmail && q.length < 2) throw invalid('Type at least 2 characters, an email or a VIN.');
        const found = await ds.identity(request.ctx, 'GET', '/internal/customers', { query: isEmail ? { email: q } : { q } });
        const customers = (Array.isArray(found) ? found : []).slice(0, 25).map(({ pin, ...c }) => c);
        return { query: q, matchType: isEmail ? 'EMAIL' : 'TEXT', customers };
      },
    );

    api.get(
      '/care/api/customers/:userId',
      { schema: { params: { type: 'object', properties: { userId: { type: 'string', minLength: 1, maxLength: 64 } } } } },
      async (request) => buildCustomer360({ ds, config, ctx: request.ctx, userId: request.params.userId, log }),
    );

    api.post(
      '/care/api/customers/:userId/cases',
      {
        schema: {
          body: {
            type: 'object',
            required: ['subject'],
            properties: {
              subject: { type: 'string', minLength: 1, maxLength: 200 },
              description: { type: 'string', maxLength: 4000 },
              vin: { type: 'string', pattern: '^([A-HJ-NPR-Za-hj-npr-z0-9]{17})?$' },
            },
          },
        },
      },
      async (request, reply) => {
        const { userId } = request.params;
        const { subject, description = '', vin } = request.body;
        let customer;
        try {
          customer = await ds.identity(request.ctx, 'GET', `/internal/customers/${enc(userId)}`);
        } catch (err) {
          if (err instanceof DownstreamError && err.status === 404) throw notFound(`No customer with id ${userId}.`);
          customer = null; // identity is down: the CRM id rule still finds the contact
        }
        const body = { contactId: crmContactIdOf(customer, userId), subject, description, channel: 'CARE' };
        if (vin) body.vin = vin.toUpperCase();
        const created = await ds.crm(request.ctx, 'POST', '/crm/v2/cases', { body });
        audit(request, 'LOG_CASE', { userId, caseNumber: created?.caseNumber });
        return reply.code(201).send(created);
      },
    );

    api.post(
      '/care/api/vehicles/:vin/commands',
      {
        schema: {
          params: vinParam,
          body: { type: 'object', required: ['type'], properties: { type: { type: 'string', enum: COMMAND_TYPES } } },
        },
      },
      async (request, reply) => {
        const vin = request.params.vin.toUpperCase();
        const { type } = request.body;
        const command = await ds.vehicle(request.ctx, 'POST', `/internal/vehicles/${enc(vin)}/commands`, { body: { type } });
        audit(request, 'COMMAND', { vin, type, commandId: command?.commandId });
        const caseNote = await writeCaseNote(
          request,
          vin,
          `Agent command ${type}`,
          `Agent ${agentLabel(request.agent)} sent the ${type} command to ${vin} from the Care Console. Command ${command?.commandId}, status ${command?.status}.`,
        );
        return reply.code(202).send({ command, caseNote });
      },
    );

    api.get(
      '/care/api/vehicles/:vin/commands/:commandId',
      { schema: { params: { ...vinParam, required: ['vin', 'commandId'], properties: { ...vinParam.properties, commandId: { type: 'string', maxLength: 64 } } } } },
      async (request) => {
        // vehicle-service counts the polls of GET /internal/commands/{commandId} and moves the command to its
        // final state. That call has no ownership check, so care-bff checks that the command is for this car.
        const vin = request.params.vin.toUpperCase();
        const { commandId } = request.params;
        let command;
        try {
          command = await ds.vehicle(request.ctx, 'GET', `/internal/commands/${enc(commandId)}`);
        } catch (err) {
          if (err instanceof DownstreamError && err.status === 404) throw notFound(`No command ${commandId}.`);
          throw err;
        }
        if (command?.vin && command.vin.toUpperCase() !== vin) throw notFound(`No command ${commandId} for ${vin}.`);
        const { tspCommandId, pollCount, dataPackId, ...view } = command || {};
        return view;
      },
    );

    api.put(
      '/care/api/vehicles/:vin/charge-settings',
      {
        schema: {
          params: vinParam,
          body: {
            type: 'object',
            minProperties: 1,
            properties: { acTargetPct: limitPct, dcTargetPct: limitPct, schedules: { type: 'array' } },
          },
        },
      },
      async (request) => {
        const vin = request.params.vin.toUpperCase();
        const path = `/internal/vehicles/${enc(vin)}/charge-settings`;
        const current = await ds.charging(request.ctx, 'GET', path);
        const next = { ...current, ...request.body };
        const chargeSettings = await ds.charging(request.ctx, 'PUT', path, { body: next });
        audit(request, 'CHARGE_SETTINGS', { vin, acTargetPct: chargeSettings?.acTargetPct, dcTargetPct: chargeSettings?.dcTargetPct });
        const caseNote = await writeCaseNote(
          request,
          vin,
          'Charge limits changed',
          `Agent ${agentLabel(request.agent)} changed the charge limits of ${vin}: AC ${current?.acTargetPct} % to ${chargeSettings?.acTargetPct} %, DC ${current?.dcTargetPct} % to ${chargeSettings?.dcTargetPct} %.`,
        );
        return { chargeSettings, caseNote };
      },
    );

    api.post(
      '/care/api/vehicles/:vin/service-requests',
      {
        schema: {
          params: vinParam,
          body: {
            type: 'object',
            required: ['serviceCenterId', 'preferredDate'],
            properties: {
              serviceCenterId: { type: 'string', minLength: 1, maxLength: 64 },
              preferredDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
              itemIds: { type: 'array', items: { type: 'string' } },
              notes: { type: 'string', maxLength: 500 },
            },
          },
        },
      },
      async (request, reply) => {
        const vin = request.params.vin.toUpperCase();
        const created = await ds.aftersales(request.ctx, 'POST', `/internal/vehicles/${enc(vin)}/service-requests`, { body: request.body });
        audit(request, 'BOOK_SERVICE', { vin, requestId: created?.requestId, status: created?.status });
        return reply.code(201).send(created);
      },
    );
  });

  return app;
}
