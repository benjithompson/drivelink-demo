// Public operations listAlerts and markAlertRead, the internal alert lookup, and the test data hooks.
import { dataPackIdOf } from '../http.js';
import { ProblemError } from '../problems.js';
import { newAlertId } from '../rules.js';
import { DuplicateAlertError } from '../store.js';

const SERVICE = 'notification-service';
const ALERT_TYPES = ['DOOR_OPEN', 'DOOR_UNLOCKED', 'LOW_TIRE', 'LOW_RANGE', 'CHARGE_COMPLETE', 'THEFT_ALARM', 'SERVICE_DUE', 'RECALL'];
const SEVERITIES = ['INFO', 'WARN', 'CRITICAL'];

// ISO-8601 without milliseconds, as in the contract examples ("2026-10-02T06:12:00Z").
export function isoSeconds(date) {
  return new Date(date).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

// The public Alert shape (contract schema `Alert`).
export function publicAlert(a) {
  const out = { id: a.id };
  if (a.vin) out.vin = a.vin;
  Object.assign(out, { type: a.type, severity: a.severity, title: a.title, body: a.body, createdAt: isoSeconds(a.createdAt), read: Boolean(a.read) });
  return out;
}

const seedSchema = {
  type: 'object',
  required: ['userId', 'type', 'severity', 'title', 'body'],
  properties: {
    id: { type: 'string', pattern: '^alr-[A-Za-z0-9-]{1,40}$' },
    userId: { type: 'string', minLength: 1 },
    vin: { type: ['string', 'null'] },
    type: { type: 'string', enum: ALERT_TYPES },
    severity: { type: 'string', enum: SEVERITIES },
    title: { type: 'string', minLength: 1 },
    body: { type: 'string', minLength: 1 },
    createdAt: { type: 'string', format: 'date-time' },
    read: { type: 'boolean' },
  },
};

export default async function alertRoutes(app, { store, requireUser, requireTestData }) {
  app.get('/v1/alerts', {
    preHandler: requireUser,
    schema: { querystring: { type: 'object', properties: { vin: { type: 'string', maxLength: 17 } } } },
  }, async (req) => {
    const list = await store.listAlerts({ userId: req.user.sub, vin: req.query.vin, limit: 100 });
    return list.map(publicAlert);
  });

  app.post('/v1/alerts/:alertId/read', { preHandler: requireUser }, async (req, reply) => {
    const ok = await store.markRead(req.params.alertId, req.user.sub);
    if (!ok) throw new ProblemError('NOT_FOUND', 'No alert with this id on the account.');
    return reply.code(204).send();
  });

  app.get('/internal/alerts', {
    schema: {
      querystring: { type: 'object', properties: { userId: { type: 'string' }, vin: { type: 'string' } } },
    },
  }, async (req) => {
    const { userId, vin } = req.query;
    if (!userId && !vin) throw new ProblemError('INVALID_REQUEST', 'Give userId, vin, or both.');
    const list = await store.listAlerts({ userId, vin, limit: 100 });
    return list.map((a) => ({ ...publicAlert(a), userId: a.userId }));
  });

  // Test data hooks.
  app.post('/internal/test-data/alerts', { preHandler: requireTestData, schema: { body: seedSchema } }, async (req, reply) => {
    const b = req.body;
    const alert = {
      id: b.id ?? newAlertId(),
      userId: b.userId,
      vin: b.vin ?? null,
      type: b.type,
      severity: b.severity,
      title: b.title,
      body: b.body,
      createdAt: b.createdAt ? new Date(b.createdAt) : new Date(),
      read: b.read ?? false,
      dataPackId: dataPackIdOf(req),
    };
    try {
      await store.insertAlert(alert);
    } catch (err) {
      if (err instanceof DuplicateAlertError) throw new ProblemError('CONFLICT', `An alert with id ${alert.id} exists.`);
      throw err;
    }
    return reply.code(201).send({ ...publicAlert(alert), userId: alert.userId, dataPackId: alert.dataPackId });
  });

  app.get('/internal/test-data/packs/:packId', { preHandler: requireTestData }, async (req) => ({
    packId: req.params.packId,
    service: SERVICE,
    counts: await store.countPack(req.params.packId),
  }));

  app.delete('/internal/test-data/packs/:packId', { preHandler: requireTestData }, async (req) => ({
    packId: req.params.packId,
    service: SERVICE,
    deleted: await store.deletePack(req.params.packId),
  }));
}
