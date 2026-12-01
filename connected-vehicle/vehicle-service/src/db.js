// Postgres database `vehicle`: registry, commands, trips.
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

const MIGRATIONS_DIR = new URL('../migrations/', import.meta.url);
const MIGRATION_LOCK = 711020; // advisory lock id, any constant

export function createDb(databaseUrl, { logger } = {}) {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 10, connectionTimeoutMillis: 3000, idleTimeoutMillis: 30000 });
  pool.on('error', (err) => logger?.warn({ msg: 'postgres pool error', error: err.message }));
  return createRepository(pool);
}

export function createRepository(pool) {
  const q = (text, params, client = pool) => client.query(text, params);

  async function tx(fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  return {
    pool,
    tx,

    async migrate() {
      const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
      const client = await pool.connect();
      try {
        await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
        for (const file of files) {
          await client.query(await readFile(new URL(file, MIGRATIONS_DIR), 'utf8'));
        }
      } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]).catch(() => {});
        client.release();
      }
      return files;
    },

    async ping() {
      await q('SELECT 1');
      return true;
    },

    async close() {
      await pool.end();
    },

    // --- vehicles ---------------------------------------------------------------------------

    async insertVehicle(client, v) {
      const { rows } = await q(
        `INSERT INTO vehicles (vin, owner_user_id, model, trim, year, color, powertrain, nickname, image_key, data_pack_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (vin) DO NOTHING
         RETURNING *`,
        [v.vin, v.ownerUserId, v.model, v.trim ?? null, v.year, v.color ?? null, v.powertrain, v.nickname, v.imageKey, v.dataPackId ?? null],
        client,
      );
      return rows[0] ?? null;
    },

    async insertTrips(client, vin, trips, dataPackId) {
      if (trips.length === 0) return 0;
      const values = [];
      const params = [];
      trips.forEach((t, i) => {
        const b = i * 10;
        values.push(`($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9},$${b + 10})`);
        params.push(t.id, vin, t.startedAt, t.endedAt, t.distanceMi, t.durationMin, t.avgMph, t.efficiency, t.efficiencyUnit, dataPackId ?? null);
      });
      await q(
        `INSERT INTO trips (trip_id, vin, started_at, ended_at, distance_mi, duration_min, avg_mph, efficiency, efficiency_unit, data_pack_id)
         VALUES ${values.join(',')}`,
        params,
        client,
      );
      return trips.length;
    },

    async getVehicle(vin) {
      const { rows } = await q('SELECT * FROM vehicles WHERE vin = $1', [vin]);
      return rows[0] ?? null;
    },

    async listVehiclesByOwner(ownerUserId) {
      const { rows } = await q('SELECT * FROM vehicles WHERE owner_user_id = $1 ORDER BY enrolled_at, vin', [ownerUserId]);
      return rows;
    },

    /** Deletes the car with its commands and trips. Returns the counts, or null when the VIN is unknown. */
    async deleteVehicle(vin) {
      return tx(async (client) => {
        const commands = await q('DELETE FROM commands WHERE vin = $1', [vin], client);
        const trips = await q('DELETE FROM trips WHERE vin = $1', [vin], client);
        const vehicles = await q('DELETE FROM vehicles WHERE vin = $1', [vin], client);
        if (vehicles.rowCount === 0) return null;
        return { vehicles: vehicles.rowCount, commands: commands.rowCount, trips: trips.rowCount };
      });
    },

    // --- trips ------------------------------------------------------------------------------

    async listTrips(vin, limit) {
      const { rows } = await q('SELECT * FROM trips WHERE vin = $1 ORDER BY started_at DESC LIMIT $2', [vin, limit]);
      return rows;
    },

    // --- commands ---------------------------------------------------------------------------

    async insertCommand(c) {
      const { rows } = await q(
        `INSERT INTO commands (command_id, vin, owner_user_id, type, status, tsp_command_id, actor, data_pack_id)
         VALUES ($1,$2,$3,$4,'QUEUED',$5,$6,$7)
         RETURNING *`,
        [c.commandId, c.vin, c.ownerUserId, c.type, c.tspCommandId, c.actor, c.dataPackId ?? null],
      );
      return rows[0];
    },

    async getCommand(commandId) {
      const { rows } = await q(
        `SELECT c.*, v.nickname FROM commands c JOIN vehicles v ON v.vin = c.vin WHERE c.command_id = $1`,
        [commandId],
      );
      return rows[0] ?? null;
    },

    /** Adds one to poll_count of an open command. Returns the new count, or null when the command is final. */
    async incrementPoll(commandId) {
      const { rows } = await q(
        `UPDATE commands SET poll_count = poll_count + 1
         WHERE command_id = $1 AND status IN ('QUEUED','PENDING')
         RETURNING poll_count`,
        [commandId],
      );
      return rows[0]?.poll_count ?? null;
    },

    async setPending(commandId, reason) {
      const { rows } = await q(
        `UPDATE commands SET status = 'PENDING', reason = $2, updated_at = now()
         WHERE command_id = $1 AND status IN ('QUEUED','PENDING')
         RETURNING *`,
        [commandId, reason ?? null],
      );
      return rows[0] ?? null;
    },

    /** Sets the final status once. Returns the row when this call made the change, else null. */
    async finalizeCommand(client, commandId, status, reason) {
      const { rows } = await q(
        `UPDATE commands SET status = $2, reason = $3, updated_at = now(), completed_at = now()
         WHERE command_id = $1 AND status IN ('QUEUED','PENDING')
         RETURNING *`,
        [commandId, status, reason ?? null],
        client,
      );
      return rows[0] ?? null;
    },

    async listCommands(vin, limit) {
      const { rows } = await q('SELECT * FROM commands WHERE vin = $1 ORDER BY created_at DESC, command_id LIMIT $2', [vin, limit]);
      return rows;
    },

    // --- data packs -------------------------------------------------------------------------

    async packCounts(packId) {
      const { rows } = await q(
        `SELECT (SELECT count(*) FROM vehicles WHERE data_pack_id = $1)::int AS vehicles,
                (SELECT count(*) FROM commands WHERE data_pack_id = $1)::int AS commands,
                (SELECT count(*) FROM trips WHERE data_pack_id = $1)::int AS trips`,
        [packId],
      );
      return rows[0];
    },

    async packVehicles(packId) {
      const { rows } = await q('SELECT * FROM vehicles WHERE data_pack_id = $1 ORDER BY vin', [packId]);
      return rows;
    },

    /** Deletes all rows of a pack: its vehicles and every command and trip of those vehicles or of the pack. */
    async deletePack(packId) {
      return tx(async (client) => {
        const commands = await q(
          'DELETE FROM commands WHERE data_pack_id = $1 OR vin IN (SELECT vin FROM vehicles WHERE data_pack_id = $1)',
          [packId],
          client,
        );
        const trips = await q(
          'DELETE FROM trips WHERE data_pack_id = $1 OR vin IN (SELECT vin FROM vehicles WHERE data_pack_id = $1)',
          [packId],
          client,
        );
        const vehicles = await q('DELETE FROM vehicles WHERE data_pack_id = $1', [packId], client);
        return { vehicles: vehicles.rowCount, commands: commands.rowCount, trips: trips.rowCount };
      });
    },
  };
}
