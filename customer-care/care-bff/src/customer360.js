import { checkInsights } from './battery-insights.js';
import { DownstreamError } from './downstream.js';
import { notFound } from './problem.js';

const enc = encodeURIComponent;

/**
 * Runs one part of the Customer 360 with its own timeout.
 * The promise never rejects: a failed part becomes {"error": "<label> (<reason>)"} in its slot.
 */
function part(label, timeoutMs, fn, log) {
  return fn(timeoutMs).then(
    (value) => ({ ok: true, value }),
    (err) => {
      const reason = err instanceof DownstreamError ? err.reason(timeoutMs) : 'internal error';
      log?.({ level: 'warn', msg: 'customer360 part failed', part: label, reason, error: err.message });
      return { ok: false, err, value: { error: `${label} (${reason})`, ...(err?.status ? { status: err.status } : {}) } };
    },
  );
}

/**
 * The batteryInsights slot of one EV. battery-insights-service answers 404 for a car without insights: that
 * is not a failure. A READY answer goes through the contract check, so a value that is not possible
 * (a negative range, a health over 100 %) never reaches the Care Console.
 */
function insightsSlot(result, vin, log) {
  if (!result.ok) return result.err?.status === 404 ? null : result.value;
  if (result.value === null) return null;
  const slot = checkInsights(result.value, vin);
  if (slot.invalid) log?.({ level: 'warn', msg: 'battery insights rejected', vin, invalid: slot.invalid });
  return slot;
}

/** CRM contact id of a customer. CRM ids are "C-<externalId>" (ARCHITECTURE.md section 7.2). */
export const crmContactIdOf = (customer, userId) => customer?.crmContactId || `C-${userId}`;

/**
 * Builds the Customer 360 (ARCHITECTURE.md section 4, care-bff).
 * Independent parts run in parallel. Each part has its own timeout (PART_TIMEOUT_MS, default 3 s).
 * Only an unknown customer (identity 404) fails the whole call.
 */
export async function buildCustomer360({ ds, config, ctx, userId, log }) {
  const t = config.partTimeoutMs;
  const uid = enc(userId);

  const customerP = part('Customer profile unavailable', t, (timeout) => ds.identity(ctx, 'GET', `/internal/customers/${uid}`, { timeout }), log);
  const vehiclesP = part('Vehicles unavailable', t, (timeout) => ds.vehicle(ctx, 'GET', '/internal/vehicles', { query: { ownerUserId: userId }, timeout }), log);
  const alertsP = part('Alerts unavailable', t, (timeout) => ds.notification(ctx, 'GET', '/internal/alerts', { query: { userId }, timeout }), log);
  const centersP = part('Service centers unavailable', t, (timeout) => ds.aftersales(ctx, 'GET', '/internal/service-centers', { timeout }), log);

  const customer = await customerP;
  if (!customer.ok && customer.err?.status === 404) throw notFound(`No customer with id ${userId}.`);

  // The CRM id comes from identity. When identity fails, the CRM id rule still finds the contact.
  const contactId = enc(crmContactIdOf(customer.ok ? customer.value : null, userId));
  const crmContactP = part('CRM unavailable', t, (timeout) => ds.crm(ctx, 'GET', `/crm/v2/contacts/${contactId}`, { timeout }), log);
  const crmCasesP = part('CRM unavailable', t, (timeout) => ds.crm(ctx, 'GET', `/crm/v2/contacts/${contactId}/cases`, { timeout }), log);

  const vehicles = await vehiclesP;
  let vehicleSlot = vehicles.value;
  if (vehicles.ok) {
    const list = Array.isArray(vehicles.value) ? vehicles.value : [];
    vehicleSlot = await Promise.all(
      list.map(async (v) => {
        const vin = enc(v.vin);
        const isEv = v.powertrain !== 'ICE';
        const [status, chargeSettings, serviceRequests, insights] = await Promise.all([
          part('Vehicle status unavailable', t, (timeout) => ds.vehicle(ctx, 'GET', `/internal/vehicles/${vin}/status`, { timeout }), log),
          isEv
            ? part('Charge settings unavailable', t, (timeout) => ds.charging(ctx, 'GET', `/internal/vehicles/${vin}/charge-settings`, { timeout }), log)
            : Promise.resolve({ ok: true, value: null }),
          part('Service requests unavailable', t, (timeout) => ds.aftersales(ctx, 'GET', `/internal/vehicles/${vin}/service-requests`, { timeout }), log),
          isEv
            ? part('Battery insights unavailable', t, (timeout) => ds.insights(ctx, 'GET', `/internal/vehicles/${vin}/battery-insights`, { timeout }), log)
            : Promise.resolve({ ok: true, value: null }),
        ]);
        // charging-service answers 404 for a car without charging (ICE). That is not a failure.
        const charge = !chargeSettings.ok && chargeSettings.err?.status === 404 ? null : chargeSettings.value;
        return { ...v, status: status.value, chargeSettings: charge, serviceRequests: serviceRequests.value, batteryInsights: insightsSlot(insights, v.vin, log) };
      }),
    );
  }

  const [crmContact, crmCases, alerts, serviceCenters] = await Promise.all([crmContactP, crmCasesP, alertsP, centersP]);
  // identity sends the PIN only to vehicle-service. Drop it in any case: the Care Console never shows it.
  const { pin, ...customerSlot } = customer.value || {};
  const slots = {
    customer: customerSlot,
    crmContact: crmContact.value,
    crmCases: crmCases.value,
    vehicles: vehicleSlot,
    alerts: alerts.value,
    serviceCenters: serviceCenters.value,
  };
  const hasError = (x) => x && typeof x === 'object' && !Array.isArray(x) && 'error' in x;
  const partial =
    Object.values(slots).some(hasError) ||
    (Array.isArray(vehicleSlot) &&
      vehicleSlot.some((v) => hasError(v.status) || hasError(v.chargeSettings) || hasError(v.serviceRequests) || hasError(v.batteryInsights)));
  return { userId, ...slots, partial };
}
