// Postgres access for the users table, and the start-up migrations.
import { readdir, readFile } from 'node:fs/promises';

const MIGRATIONS_DIR = new URL('../migrations/', import.meta.url);
const MIGRATION_LOCK = 72_101; // pg_advisory_lock key of identity-service

export async function runMigrations(pool) {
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
}

const COLUMNS = `user_id, email, password_hash, name, role, pin, units_distance, units_temperature,
  phone, tier, crm_contact_id, data_pack_id, created_at`;

function toUser(row) {
  if (!row) return null;
  return {
    userId: row.user_id,
    email: row.email,
    passwordHash: row.password_hash,
    name: row.name,
    role: row.role,
    pin: row.pin,
    units: { distance: row.units_distance, temperature: row.units_temperature },
    phone: row.phone,
    tier: row.tier,
    crmContactId: row.crm_contact_id,
    dataPackId: row.data_pack_id,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };
}

export class DuplicateEmailError extends Error {}
export class DuplicateUserIdError extends Error {}

export function createUsersRepo(pool) {
  return {
    async insert(u) {
      try {
        const { rows } = await pool.query(
          `INSERT INTO users (user_id, email, password_hash, name, role, pin, units_distance, units_temperature,
             phone, tier, data_pack_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING ${COLUMNS}`,
          [u.userId, u.email, u.passwordHash, u.name, u.role, u.pin, u.units.distance, u.units.temperature,
            u.phone, u.tier, u.dataPackId],
        );
        return toUser(rows[0]);
      } catch (err) {
        if (err.code === '23505' && err.constraint === 'users_email_key') throw new DuplicateEmailError(u.email);
        if (err.code === '23505' && err.constraint === 'users_pkey') throw new DuplicateUserIdError(u.userId);
        throw err;
      }
    },
    async setCrmContactId(userId, crmContactId) {
      await pool.query('UPDATE users SET crm_contact_id = $2 WHERE user_id = $1', [userId, crmContactId]);
    },
    async findById(userId) {
      const { rows } = await pool.query(`SELECT ${COLUMNS} FROM users WHERE user_id = $1`, [userId]);
      return toUser(rows[0]);
    },
    async findByEmail(email) {
      const { rows } = await pool.query(`SELECT ${COLUMNS} FROM users WHERE email = $1`, [email.toLowerCase()]);
      return toUser(rows[0]);
    },
    async search({ email, q, limit = 25 }) {
      if (email) {
        const user = await this.findByEmail(email);
        return user ? [user] : [];
      }
      if (q) {
        const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        const { rows } = await pool.query(
          `SELECT ${COLUMNS} FROM users WHERE name ILIKE $1 OR email ILIKE $1 ORDER BY created_at DESC LIMIT $2`,
          [pattern, limit],
        );
        return rows.map(toUser);
      }
      const { rows } = await pool.query(`SELECT ${COLUMNS} FROM users ORDER BY created_at DESC LIMIT $1`, [limit]);
      return rows.map(toUser);
    },
    async deleteById(userId) {
      const { rowCount } = await pool.query('DELETE FROM users WHERE user_id = $1', [userId]);
      return rowCount;
    },
    async findByPack(packId) {
      const { rows } = await pool.query(`SELECT ${COLUMNS} FROM users WHERE data_pack_id = $1`, [packId]);
      return rows.map(toUser);
    },
    async countByPack(packId) {
      const { rows } = await pool.query('SELECT count(*)::int AS n FROM users WHERE data_pack_id = $1', [packId]);
      return rows[0].n;
    },
    async ping() {
      await pool.query('SELECT 1');
    },
  };
}
