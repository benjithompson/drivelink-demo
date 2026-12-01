// In-test fake of the TSP upstream (ARCHITECTURE.md section 7.1). Stateful: it stores cars and
// applies LOCK/UNLOCK/START/STOP. It answers command polls by the X-Poll-Attempt header and
// supports the scenarios vehicle-offline, command-fails, vehicle-asleep, command-timeout,
// slow-vehicle (no delay) and server-error.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

function readJson(req) {
  return new Promise((resolve) => {
    let s = '';
    req.on('data', (d) => (s += d));
    req.on('end', () => {
      try {
        resolve(s ? JSON.parse(s) : undefined);
      } catch {
        resolve(undefined);
      }
    });
  });
}

function pollAnswer(scenario, attempt) {
  switch (scenario) {
    case 'command-fails':
      return attempt <= 1 ? { status: 'PENDING' } : { status: 'FAILED', reason: 'DOOR_OPEN' };
    case 'vehicle-asleep':
      if (attempt <= 2) return { status: 'PENDING', reason: 'WAKING' };
      return attempt <= 4 ? { status: 'PENDING' } : { status: 'SUCCEEDED' };
    case 'command-timeout':
      return { status: 'PENDING' };
    case 'slow-vehicle':
      return attempt <= 8 ? { status: 'PENDING' } : { status: 'SUCCEEDED' };
    case 'fast':
      return { status: 'SUCCEEDED' };
    default:
      return attempt <= 2 ? { status: 'PENDING' } : { status: 'SUCCEEDED' };
  }
}

export function createFakeTsp({ apiKey = 'test-tsp-key' } = {}) {
  const cars = new Map();
  const commands = new Map();
  const requests = [];

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://fake');
    const body = await readJson(req);
    const scenario = req.headers['x-scenario'];
    requests.push({ method: req.method, path: url.pathname, headers: req.headers, body });
    const send = (status, json) => {
      res.writeHead(status, json === undefined ? {} : { 'content-type': 'application/json' });
      res.end(json === undefined ? undefined : JSON.stringify(json));
    };
    if (req.headers['x-tsp-api-key'] !== apiKey) return send(401, { code: 'UNAUTHORIZED' });
    if (scenario === 'server-error') return send(500, { code: 'INTERNAL' });

    let m;
    if (req.method === 'POST' && url.pathname === '/tsp/v1/enrollments') {
      cars.set(body.vin, { engineOn: false, ...body });
      return send(201, { vin: body.vin, enrollmentId: `enr-${body.vin}`, status: 'ACTIVE' });
    }
    if (req.method === 'DELETE' && (m = /^\/tsp\/v1\/enrollments\/([^/]+)$/.exec(url.pathname))) {
      cars.delete(m[1]);
      return send(204);
    }
    if (req.method === 'GET' && (m = /^\/tsp\/v1\/vehicles\/([^/]+)\/state$/.exec(url.pathname))) {
      const car = cars.get(m[1]);
      if (!car) return send(404, { code: 'NOT_FOUND' });
      return send(200, {
        vin: car.vin,
        powertrain: car.powertrain,
        locked: car.locked,
        engineOn: car.engineOn,
        connectivity: scenario === 'vehicle-offline' ? 'OFFLINE' : 'ONLINE',
        batteryPct: car.batteryPct,
        rangeMi: car.rangeMi,
        fuelPct: car.fuelPct,
        odometerMi: car.odometerMi,
        acTargetPct: car.acTargetPct,
        dcTargetPct: car.dcTargetPct,
        lat: car.lat,
        lon: car.lon,
        capturedAt: new Date().toISOString(),
      });
    }
    if (req.method === 'POST' && (m = /^\/tsp\/v1\/vehicles\/([^/]+)\/commands$/.exec(url.pathname))) {
      const car = cars.get(m[1]);
      if (!car) return send(404, { code: 'NOT_FOUND' });
      if (scenario === 'vehicle-offline') return send(409, { code: 'VEHICLE_OFFLINE' });
      if (body?.type === 'LOCK') car.locked = true;
      if (body?.type === 'UNLOCK') car.locked = false;
      if (body?.type === 'START') car.engineOn = true;
      if (body?.type === 'STOP') car.engineOn = false;
      const tspCommandId = `tsp-${randomBytes(4).toString('hex')}`;
      commands.set(tspCommandId, { vin: car.vin, type: body?.type });
      return send(202, { tspCommandId, vin: car.vin, type: body?.type, status: 'QUEUED' });
    }
    if (req.method === 'GET' && (m = /^\/tsp\/v1\/commands\/([^/]+)$/.exec(url.pathname))) {
      if (!commands.has(m[1])) return send(404, { code: 'NOT_FOUND' });
      const attempt = Number(req.headers['x-poll-attempt'] ?? 1);
      return send(200, { tspCommandId: m[1], ...pollAnswer(scenario, attempt) });
    }
    if (req.method === 'PUT' && (m = /^\/tsp\/v1\/vehicles\/([^/]+)\/charge-limits$/.exec(url.pathname))) {
      const car = cars.get(m[1]);
      if (!car) return send(404, { code: 'NOT_FOUND' });
      Object.assign(car, body);
      return send(200, body);
    }
    return send(404, { code: 'NO_ROUTE' });
  });

  return {
    server,
    cars,
    commands,
    requests,
    apiKey,
    async listen(port = 0) {
      await new Promise((r) => server.listen(port, '127.0.0.1', r));
      return `http://127.0.0.1:${server.address().port}`;
    },
    async close() {
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
    },
  };
}
