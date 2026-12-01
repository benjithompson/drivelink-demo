// Client for the Telematics Service Provider upstream (ARCHITECTURE.md section 7.1).
import { createHttpClient } from './http-client.js';
import { UpstreamError } from './problems.js';

export class VehicleOfflineError extends Error {
  constructor() {
    super('The TSP reports that the vehicle is offline.');
  }
}

function ctxHeaders(ctx = {}) {
  const h = {};
  if (ctx.correlationId) h['x-correlation-id'] = ctx.correlationId;
  if (ctx.scenario) h['x-scenario'] = ctx.scenario;
  return h;
}

function fail(what, res) {
  return new UpstreamError('TSP', `The TSP answered ${res.status} to ${what}.`, { status: res.status });
}

export function createTspClient({ baseUrl, apiKey, timeoutMs, logger, fetchImpl }) {
  const http = createHttpClient({
    name: 'TSP',
    baseUrl,
    timeoutMs,
    headers: { 'x-tsp-api-key': apiKey },
    logger,
    fetchImpl,
  });

  return {
    async enroll(enrollment, ctx) {
      const res = await http.request('POST', '/tsp/v1/enrollments', { body: enrollment, headers: ctxHeaders(ctx) });
      // 409 means the TSP already has the car (for example after an earlier failed attempt). Treat it as enrolled.
      if (res.status === 201 || res.status === 200 || res.status === 409) {
        return res.body ?? { vin: enrollment.vin, enrollmentId: `enr-${enrollment.vin}`, status: 'ACTIVE' };
      }
      throw fail('the enrollment', res);
    },

    async unenroll(vin, ctx) {
      const res = await http.request('DELETE', `/tsp/v1/enrollments/${encodeURIComponent(vin)}`, { headers: ctxHeaders(ctx) });
      // 404: the TSP does not know the car. The goal (no enrollment) is met.
      if (res.status === 204 || res.status === 200 || res.status === 404) return;
      throw fail('the unenrollment', res);
    },

    async getState(vin, ctx) {
      const res = await http.request('GET', `/tsp/v1/vehicles/${encodeURIComponent(vin)}/state`, { headers: ctxHeaders(ctx) });
      if (res.status === 200 && res.body) return res.body;
      if (res.status === 404) throw new UpstreamError('TSP', 'The TSP has no enrollment for this vehicle.', { status: 404 });
      throw fail('the state request', res);
    },

    async sendCommand(vin, { type, params }, ctx) {
      const body = params ? { type, params } : { type };
      const res = await http.request('POST', `/tsp/v1/vehicles/${encodeURIComponent(vin)}/commands`, { body, headers: ctxHeaders(ctx) });
      if ((res.status === 202 || res.status === 200 || res.status === 201) && res.body?.tspCommandId) return res.body;
      if (res.status === 409) throw new VehicleOfflineError();
      throw fail('the command', res);
    },

    async getCommand(tspCommandId, pollAttempt, ctx) {
      const res = await http.request('GET', `/tsp/v1/commands/${encodeURIComponent(tspCommandId)}`, {
        headers: { ...ctxHeaders(ctx), 'x-poll-attempt': String(pollAttempt) },
      });
      if (res.status === 200 && res.body?.status) return res.body;
      throw fail('the command poll', res);
    },
  };
}
