// Internal API of identity-service (ARCHITECTURE.md section 4) and its test data hooks (section 2.2).
import { dataPackIdOf, outboundHeaders } from '../http.js';
import { ProblemError } from '../problems.js';
import { publicCustomer } from '../customers.js';

const SERVICE = 'identity-service';

const createCustomerSchema = {
  type: 'object',
  required: ['email', 'password', 'name'],
  additionalProperties: false,
  properties: {
    userId: { type: 'string', pattern: '^usr-[A-Za-z0-9-]{1,64}$' },
    email: { type: 'string', pattern: '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$', maxLength: 254 },
    password: { type: 'string', minLength: 1, maxLength: 72 },
    name: { type: 'string', minLength: 1, maxLength: 200 },
    pin: { type: 'string', pattern: '^[0-9]{4}$' },
    role: { type: 'string', enum: ['CUSTOMER', 'AGENT'] },
    units: {
      type: 'object',
      additionalProperties: false,
      properties: { distance: { type: 'string', enum: ['MI', 'KM'] }, temperature: { type: 'string', enum: ['F', 'C'] } },
    },
    phone: { type: ['string', 'null'], maxLength: 40 },
    tier: { type: ['string', 'null'], maxLength: 40 },
  },
};

const ctxOf = (req) => ({
  correlationId: req.correlationId,
  dataPackId: dataPackIdOf(req),
  upstreamHeaders: outboundHeaders(req),
});

export default async function internalRoutes(app, { users, customers, requireTestData, testDataKeyValid }) {
  app.post('/internal/customers', { schema: { body: createCustomerSchema } }, async (req, reply) => {
    // A fixed userId is a test data feature (baseline pack usr-1001). Only a caller with the test data key may set it.
    if (req.body.userId !== undefined && !testDataKeyValid(req)) {
      throw new ProblemError('FORBIDDEN', 'A fixed userId needs test data hooks on and a correct X-Test-Data-Key header.');
    }
    const user = await customers.create(req.body, ctxOf(req));
    return reply.code(201).send({
      userId: user.userId,
      email: user.email,
      name: user.name,
      role: user.role,
      crmContactId: user.crmContactId,
    });
  });

  app.get('/internal/customers', {
    schema: {
      querystring: {
        type: 'object',
        properties: { email: { type: 'string', maxLength: 254 }, q: { type: 'string', maxLength: 200 } },
      },
    },
  }, async (req) => {
    const found = await users.search({ email: req.query.email?.trim(), q: req.query.q?.trim(), limit: 25 });
    return found.map(publicCustomer);
  });

  app.get('/internal/customers/:userId', async (req) => {
    const user = await users.findById(req.params.userId);
    if (!user) throw new ProblemError('NOT_FOUND', `No customer with userId ${req.params.userId}.`);
    const body = {
      ...publicCustomer(user),
      phone: user.phone,
      tier: user.tier,
      units: user.units,
      dataPackId: user.dataPackId,
    };
    if (req.headers['x-caller'] === 'vehicle-service') body.pin = user.pin;
    return body;
  });

  app.delete('/internal/customers/:userId', async (req, reply) => {
    const user = await users.findById(req.params.userId);
    if (!user) throw new ProblemError('NOT_FOUND', `No customer with userId ${req.params.userId}.`);
    await customers.remove(user, ctxOf(req));
    return reply.code(204).send();
  });

  // Test data hooks.
  app.get('/internal/test-data/packs/:packId', { preHandler: requireTestData }, async (req) => ({
    packId: req.params.packId,
    service: SERVICE,
    counts: { customers: await users.countByPack(req.params.packId) },
  }));

  app.delete('/internal/test-data/packs/:packId', { preHandler: requireTestData }, async (req, reply) => {
    const { packId } = req.params;
    const deleted = { customers: 0, crmContacts: 0, refreshTokens: 0 };
    const failures = [];
    for (const user of await users.findByPack(packId)) {
      try {
        const r = await customers.remove(user, { ...ctxOf(req), dataPackId: packId });
        deleted.customers += 1;
        if (r.crmContactDeleted) deleted.crmContacts += 1;
        deleted.refreshTokens += r.refreshTokens;
      } catch (err) {
        failures.push({ userId: user.userId, detail: err.detail ?? err.message });
      }
    }
    if (failures.length > 0) {
      // Keep the failed customers so that a second teardown can finish the work.
      return reply.code(502).send({ packId, service: SERVICE, deleted, failures });
    }
    return { packId, service: SERVICE, deleted };
  });
}
