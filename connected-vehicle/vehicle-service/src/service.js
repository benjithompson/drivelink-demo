// Use cases of vehicle-service. The public and the internal routes both call these.
import { randomBytes } from 'node:crypto';
import { TOPICS, envelope } from './events.js';
import { FINAL_STATUSES, mapTspCommand, publicCommand } from './mapping.js';
import { UpstreamError, problems } from './problems.js';
import { composeLocation, composeStatus } from './status.js';
import { generateTrips } from './trips.js';
import { VehicleOfflineError } from './tsp.js';

const newCommandId = () => `cmd-${randomBytes(4).toString('hex')}`;

export const ENROLLMENT_DEFAULTS = {
  locked: true,
  batteryPct: 72,
  rangeMiEv: 226,
  rangeMiIce: 318,
  fuelPct: 62,
  odometerMi: 18452,
  acTargetPct: 80,
  dcTargetPct: 90,
};

// Default positions near Seattle (47.6, -122.3). The ICE car parks a little further north.
const DEFAULT_POSITION = { EV: { lat: 47.6062, lon: -122.3321 }, ICE: { lat: 47.6205, lon: -122.3493 }, HYBRID: { lat: 47.6097, lon: -122.3331 } };

export function enrollmentBody(v) {
  const s = v.initialState ?? {};
  const battery = v.powertrain === 'EV' || v.powertrain === 'HYBRID';
  const fuel = v.powertrain === 'ICE' || v.powertrain === 'HYBRID';
  const pos = DEFAULT_POSITION[v.powertrain] ?? DEFAULT_POSITION.EV;
  return {
    vin: v.vin,
    powertrain: v.powertrain,
    locked: s.locked ?? ENROLLMENT_DEFAULTS.locked,
    batteryPct: battery ? (s.batteryPct ?? ENROLLMENT_DEFAULTS.batteryPct) : null,
    rangeMi: s.rangeMi ?? (battery && !fuel ? ENROLLMENT_DEFAULTS.rangeMiEv : ENROLLMENT_DEFAULTS.rangeMiIce),
    fuelPct: fuel ? (s.fuelPct ?? ENROLLMENT_DEFAULTS.fuelPct) : null,
    odometerMi: s.odometerMi ?? ENROLLMENT_DEFAULTS.odometerMi,
    lat: s.lat ?? pos.lat,
    lon: s.lon ?? pos.lon,
    acTargetPct: battery ? ENROLLMENT_DEFAULTS.acTargetPct : null,
    dcTargetPct: battery ? ENROLLMENT_DEFAULTS.dcTargetPct : null,
  };
}

export function createVehicleService({ db, cache, events, tsp, config, logger }) {
  async function tspState(vin, ctx) {
    const cached = await cache.getState(vin, ctx.scenario);
    if (cached) return cached;
    const state = await tsp.getState(vin, ctx);
    await cache.setState(vin, ctx.scenario, state, config.statusCacheTtlS);
    return state;
  }

  async function publish(topic, key, type, data, ctx) {
    await events.publish(topic, key, envelope(type, data, ctx));
  }

  return {
    async status(vehicle, ctx) {
      return composeStatus(vehicle, await tspState(vehicle.vin, ctx));
    },

    async location(vehicle, ctx) {
      const loc = composeLocation(vehicle, await tspState(vehicle.vin, ctx));
      if (!Number.isFinite(loc.lat) || !Number.isFinite(loc.lon)) throw new UpstreamError('TSP', 'The TSP state has no position.');
      return loc;
    },

    /** Forwards the command to the TSP and stores it as QUEUED. */
    async sendCommand(vehicle, { type, params, actor }, ctx) {
      let tspCommand;
      try {
        tspCommand = await tsp.sendCommand(vehicle.vin, { type, params }, ctx);
      } catch (err) {
        if (err instanceof VehicleOfflineError) throw problems.vehicleOffline();
        throw err;
      }
      const row = await db.insertCommand({
        commandId: newCommandId(),
        vin: vehicle.vin,
        ownerUserId: vehicle.owner_user_id,
        type,
        tspCommandId: tspCommand.tspCommandId,
        actor,
        dataPackId: vehicle.data_pack_id,
      });
      // The TSP changes the car state when it accepts the command.
      await cache.invalidateState(vehicle.vin);
      return publicCommand(row);
    },

    /**
     * One poll. Final commands answer from the database. Open commands count the poll, ask the TSP
     * with X-Poll-Attempt = poll count, and store the result. The first final result publishes CommandCompleted.
     */
    async pollCommand(row, ctx) {
      if (FINAL_STATUSES.has(row.status)) return publicCommand(row);
      const attempt = await db.incrementPoll(row.command_id);
      if (attempt === null) return publicCommand((await db.getCommand(row.command_id)) ?? row);

      const mapped = mapTspCommand(await tsp.getCommand(row.tsp_command_id, attempt, ctx));
      if (!FINAL_STATUSES.has(mapped.status)) {
        const updated = await db.setPending(row.command_id, mapped.reason);
        return publicCommand(updated ?? (await db.getCommand(row.command_id)));
      }

      // Store and publish in one transaction: when Kafka refuses the event, the command stays open
      // and the next poll tries again (at-least-once delivery).
      await db.tx(async (client) => {
        const done = await db.finalizeCommand(client, row.command_id, mapped.status, mapped.reason);
        if (!done) return;
        const data = {
          commandId: done.command_id,
          vin: done.vin,
          ownerUserId: done.owner_user_id,
          nickname: row.nickname,
          type: done.type,
          status: done.status,
          ...(done.reason ? { reason: done.reason } : {}),
          actor: done.actor,
        };
        await publish(TOPICS.command, done.vin, 'CommandCompleted', data, { ...ctx, dataPackId: done.data_pack_id });
      });
      await cache.invalidateState(row.vin);
      return publicCommand(await db.getCommand(row.command_id));
    },

    /** Enrolls the car at the TSP, stores it with its trips, publishes VehicleEnrolled. */
    async enroll(v, ctx) {
      if (await db.getVehicle(v.vin)) throw problems.alreadyEnrolled(v.vin);
      const enrollment = enrollmentBody(v);
      await tsp.enroll(enrollment, ctx);
      try {
        return await db.tx(async (client) => {
          const row = await db.insertVehicle(client, { ...v, dataPackId: ctx.dataPackId });
          if (!row) throw problems.alreadyEnrolled(v.vin);
          const trips = generateTrips({ vin: v.vin, powertrain: v.powertrain, count: v.trips ?? 0 });
          await db.insertTrips(client, v.vin, trips, ctx.dataPackId);
          await publish(
            TOPICS.lifecycle,
            v.vin,
            'VehicleEnrolled',
            { vin: v.vin, ownerUserId: v.ownerUserId, powertrain: v.powertrain, model: v.model, nickname: v.nickname, odometerMi: enrollment.odometerMi },
            ctx,
          );
          return row;
        });
      } catch (err) {
        // Compensate: no TSP enrollment remains without a registry row.
        await tsp.unenroll(v.vin, ctx).catch((e) => logger.error({ msg: 'compensating unenroll failed', vin: v.vin, error: e.message, correlationId: ctx.correlationId }));
        throw err;
      }
    },

    /** Unenrolls the car at the TSP, deletes it with its commands and trips, publishes VehicleUnenrolled. */
    async unenroll(vehicle, ctx) {
      await tsp.unenroll(vehicle.vin, ctx);
      const deleted = await db.deleteVehicle(vehicle.vin);
      await cache.invalidateState(vehicle.vin);
      if (deleted) {
        await publish(TOPICS.lifecycle, vehicle.vin, 'VehicleUnenrolled', { vin: vehicle.vin, ownerUserId: vehicle.owner_user_id }, { ...ctx, dataPackId: vehicle.data_pack_id });
      }
      return deleted;
    },

    async packCounts(packId) {
      return db.packCounts(packId);
    },

    /** Teardown of one data pack: TSP enrollments, rows, and one VehicleUnenrolled per car. */
    async packTeardown(packId, ctx) {
      const vehicles = await db.packVehicles(packId);
      for (const v of vehicles) await tsp.unenroll(v.vin, ctx);
      const deleted = await db.deletePack(packId);
      for (const v of vehicles) {
        await cache.invalidateState(v.vin);
        await publish(TOPICS.lifecycle, v.vin, 'VehicleUnenrolled', { vin: v.vin, ownerUserId: v.owner_user_id }, { ...ctx, dataPackId: packId });
      }
      return deleted;
    },
  };
}
