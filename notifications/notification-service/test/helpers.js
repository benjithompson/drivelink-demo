// Test fakes: an in-memory store with the same interface as the Mongo store.
import { DuplicateAlertError } from '../src/store.js';

export function fakeStore() {
  const alerts = new Map();
  const owners = new Map();
  const processed = new Map();
  const byNewest = (a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1);
  return {
    alerts, owners, processed,
    async insertAlert(a) { if (alerts.has(a.id)) throw new DuplicateAlertError(a.id); alerts.set(a.id, { ...a }); return a; },
    async insertAlertOnce(a) { if (![...alerts.values()].some((x) => x.sourceEventId === a.sourceEventId)) alerts.set(a.id, { ...a }); },
    async listAlerts({ userId, vin, limit = 100 }) {
      return [...alerts.values()].filter((a) => (!userId || a.userId === userId) && (!vin || a.vin === vin)).sort(byNewest).slice(0, limit);
    },
    async markRead(id, userId) { const a = alerts.get(id); if (!a || a.userId !== userId) return false; a.read = true; return true; },
    async deleteAlertsByVin(vin) { let n = 0; for (const [k, a] of alerts) if (a.vin === vin) { alerts.delete(k); n += 1; } return n; },
    async deleteAlertsByUser(u) { let n = 0; for (const [k, a] of alerts) if (a.userId === u) { alerts.delete(k); n += 1; } return n; },
    async upsertOwner(o) { owners.set(o.vin, { ...o }); },
    async getOwner(vin) { return owners.get(vin) ?? null; },
    async deleteOwner(vin) { return owners.delete(vin) ? 1 : 0; },
    async deleteOwnersByUser(u) { let n = 0; for (const [k, o] of owners) if (o.ownerUserId === u) { owners.delete(k); n += 1; } return n; },
    async isProcessed(id) { return processed.has(id); },
    async markProcessed(id, meta) { processed.set(id, meta); },
    async countPack(p) {
      return { alerts: [...alerts.values()].filter((a) => a.dataPackId === p).length, vehicleOwners: [...owners.values()].filter((o) => o.dataPackId === p).length };
    },
    async deletePack(p) {
      const counts = await this.countPack(p);
      for (const [k, a] of alerts) if (a.dataPackId === p) alerts.delete(k);
      for (const [k, o] of owners) if (o.dataPackId === p) owners.delete(k);
      return counts;
    },
    async ping() {},
  };
}

export const silentLogger = { info() {}, warn() {}, error() {} };

let seq = 0;
export function envelope(type, data, extra = {}) {
  seq += 1;
  return {
    eventId: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    type,
    version: 1,
    occurredAt: new Date(Date.UTC(2026, 9, 2, 6, 0, seq)).toISOString(),
    source: 'test',
    correlationId: `corr-${seq}`,
    dataPackId: 'pk-abc234',
    data,
    ...extra,
  };
}
