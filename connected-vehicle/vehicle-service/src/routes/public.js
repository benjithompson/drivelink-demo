// Public mobile API operations owned by vehicle-service (ARCHITECTURE.md section 3).
import { verifyBearer } from '../auth.js';
import { checkPin, CustomerNotFoundError } from '../identity.js';
import { COMMAND_TYPES, publicTrip, publicVehicle } from '../mapping.js';
import { UpstreamError, problems } from '../problems.js';

export const climateParamsSchema = {
  type: 'object',
  required: ['tempMode', 'durationMin'],
  properties: {
    tempMode: { type: 'string', enum: ['OFF', 'LO', 'SET', 'HI'] },
    tempF: { type: 'integer', minimum: 62, maximum: 82 },
    frontDefrost: { type: 'boolean' },
    rearDefrost: { type: 'boolean' },
    heatedSteeringWheel: { type: 'boolean' },
    heatedSeats: { type: 'integer', minimum: 0, maximum: 3 },
    durationMin: { type: 'integer', minimum: 1, maximum: 10 },
    presetId: { type: 'string' },
  },
};

const sendCommandSchema = {
  body: {
    type: 'object',
    required: ['type', 'pin'],
    properties: {
      type: { type: 'string', enum: COMMAND_TYPES },
      pin: { type: 'string', pattern: '^[0-9]{4}$' },
      params: climateParamsSchema,
    },
  },
};

const listTripsSchema = {
  querystring: {
    type: 'object',
    properties: { limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
  },
};

export async function publicRoutes(app) {
  const { config, db, cache, identity, service } = app.deps;

  app.addHook('onRequest', async (request) => {
    request.user = verifyBearer(request.headers.authorization, config.jwtSecret);
  });

  /** The caller's car, or 404 NOT_FOUND when the caller does not own the VIN. */
  async function ownedVehicle(request) {
    const vehicle = await db.getVehicle(request.params.vin);
    if (!vehicle || vehicle.owner_user_id !== request.user.userId) throw problems.vehicleNotFound();
    return vehicle;
  }

  app.get('/vehicles', async (request) => {
    const rows = await db.listVehiclesByOwner(request.user.userId);
    return rows.map(publicVehicle);
  });

  app.get('/vehicles/:vin/status', async (request) => service.status(await ownedVehicle(request), request.ctx));

  app.get('/vehicles/:vin/location', async (request) => service.location(await ownedVehicle(request), request.ctx));

  app.get('/vehicles/:vin/trips', { schema: listTripsSchema }, async (request) => {
    const vehicle = await ownedVehicle(request);
    return (await db.listTrips(vehicle.vin, request.query.limit)).map(publicTrip);
  });

  app.post('/vehicles/:vin/commands', { schema: sendCommandSchema }, async (request, reply) => {
    const vehicle = await ownedVehicle(request);
    const { type, pin, params } = request.body;
    let ok;
    try {
      ok = await checkPin({ identity, cache, ttlS: config.pinCacheTtlS }, request.user.userId, pin, request.ctx);
    } catch (err) {
      if (err instanceof CustomerNotFoundError) throw new UpstreamError('identity-service', 'identity-service has no customer record for this account.');
      throw err;
    }
    if (!ok) throw problems.invalidPin();
    const command = await service.sendCommand(vehicle, { type, params, actor: request.user.userId }, request.ctx);
    reply.code(202).header('location', `/v1/commands/${command.commandId}`);
    return command;
  });

  // The app may send X-Poll-Attempt. The server ignores it and counts the polls itself.
  app.get('/commands/:commandId', async (request) => {
    const row = await db.getCommand(request.params.commandId);
    if (!row || row.owner_user_id !== request.user.userId) throw problems.commandNotFound();
    return service.pollCommand(row, request.ctx);
  });
}
