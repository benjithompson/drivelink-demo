// Internal API (ARCHITECTURE.md section 4, vehicle-service). Not routed by the gateway.
import { COMMAND_TYPES, commandHistoryItem, internalVehicle } from '../mapping.js';
import { problems } from '../problems.js';
import { climateParamsSchema } from './public.js';

const VIN_PATTERN = '^[A-HJ-NPR-Z0-9]{17}$';

const enrollSchema = {
  body: {
    type: 'object',
    required: ['vin', 'ownerUserId', 'model', 'year', 'powertrain', 'nickname', 'imageKey'],
    properties: {
      vin: { type: 'string', pattern: VIN_PATTERN },
      ownerUserId: { type: 'string', minLength: 1 },
      model: { type: 'string', minLength: 1 },
      trim: { type: 'string' },
      year: { type: 'integer', minimum: 1990, maximum: 2100 },
      color: { type: 'string' },
      powertrain: { type: 'string', enum: ['EV', 'ICE', 'HYBRID'] },
      nickname: { type: 'string', minLength: 1 },
      imageKey: { type: 'string', minLength: 1 },
      initialState: {
        type: 'object',
        properties: {
          locked: { type: 'boolean' },
          batteryPct: { type: 'integer', minimum: 0, maximum: 100 },
          rangeMi: { type: 'integer', minimum: 0 },
          fuelPct: { type: 'integer', minimum: 0, maximum: 100 },
          odometerMi: { type: 'integer', minimum: 0 },
          lat: { type: 'number', minimum: -90, maximum: 90 },
          lon: { type: 'number', minimum: -180, maximum: 180 },
        },
      },
      trips: { type: 'integer', minimum: 0, maximum: 200 },
    },
  },
};

const agentCommandSchema = {
  headers: { type: 'object', required: ['x-actor'], properties: { 'x-actor': { type: 'string', minLength: 1 } } },
  body: {
    type: 'object',
    required: ['type'],
    properties: { type: { type: 'string', enum: COMMAND_TYPES }, params: climateParamsSchema },
  },
};

const limitSchema = (def, max) => ({
  querystring: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: max, default: def } } },
});

export async function internalRoutes(app) {
  const { db, service } = app.deps;

  async function vehicleOr404(vin) {
    const vehicle = await db.getVehicle(vin);
    if (!vehicle) throw problems.vehicleNotFound();
    return vehicle;
  }

  app.post('/vehicles', { schema: enrollSchema }, async (request, reply) => {
    const row = await service.enroll(request.body, request.ctx);
    reply.code(201).header('location', `/internal/vehicles/${row.vin}`);
    return internalVehicle(row);
  });

  app.get('/vehicles', async (request) => {
    const ownerUserId = request.query.ownerUserId;
    if (typeof ownerUserId !== 'string' || ownerUserId === '') throw problems.invalidRequest('Query parameter ownerUserId is required.');
    return (await db.listVehiclesByOwner(ownerUserId)).map(internalVehicle);
  });

  app.get('/vehicles/:vin', async (request) => internalVehicle(await vehicleOr404(request.params.vin)));

  app.get('/vehicles/:vin/status', async (request) => service.status(await vehicleOr404(request.params.vin), request.ctx));

  app.post('/vehicles/:vin/commands', { schema: agentCommandSchema }, async (request, reply) => {
    const vehicle = await vehicleOr404(request.params.vin);
    const command = await service.sendCommand(
      vehicle,
      { type: request.body.type, params: request.body.params, actor: request.headers['x-actor'] },
      request.ctx,
    );
    reply.code(202).header('location', `/internal/commands/${command.commandId}`);
    return command;
  });

  app.get('/vehicles/:vin/commands', { schema: limitSchema(20, 200) }, async (request) => {
    const vehicle = await vehicleOr404(request.params.vin);
    return (await db.listCommands(vehicle.vin, request.query.limit)).map(commandHistoryItem);
  });

  // Addition to ARCHITECTURE.md section 4: the poll of an agent command (no PIN, no token).
  app.get('/commands/:commandId', async (request) => {
    const row = await db.getCommand(request.params.commandId);
    if (!row) throw problems.commandNotFound();
    return service.pollCommand(row, request.ctx);
  });

  app.delete('/vehicles/:vin', async (request, reply) => {
    const vehicle = await vehicleOr404(request.params.vin);
    await service.unenroll(vehicle, request.ctx);
    reply.code(204).send();
  });
}
