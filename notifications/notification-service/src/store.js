// Mongo access for database `notifications`.
// Collections: alerts, vehicle_owners (owner projection from VehicleEnrolled), processed_events (idempotency).
export const PROCESSED_EVENT_TTL_SEC = 30 * 24 * 3600;

export class DuplicateAlertError extends Error {}

const toAlert = (doc) => (doc ? { id: doc._id, ...Object.fromEntries(Object.entries(doc).filter(([k]) => k !== '_id')) } : null);

export function createMongoStore(db) {
  const alerts = db.collection('alerts');
  const owners = db.collection('vehicle_owners');
  const processed = db.collection('processed_events');

  return {
    async ensureIndexes() {
      await alerts.createIndex({ userId: 1, createdAt: -1 });
      await alerts.createIndex({ vin: 1, createdAt: -1 });
      await alerts.createIndex({ dataPackId: 1 });
      await alerts.createIndex(
        { sourceEventId: 1 },
        { unique: true, partialFilterExpression: { sourceEventId: { $type: 'string' } } },
      );
      await owners.createIndex({ ownerUserId: 1 });
      await owners.createIndex({ dataPackId: 1 });
      await processed.createIndex({ processedAt: 1 }, { expireAfterSeconds: PROCESSED_EVENT_TTL_SEC });
    },

    // Seeded alert (test data hook). Duplicate id -> DuplicateAlertError.
    async insertAlert(alert) {
      const { id, ...rest } = alert;
      try {
        await alerts.insertOne({ _id: id, ...rest });
      } catch (err) {
        if (err.code === 11000) throw new DuplicateAlertError(id);
        throw err;
      }
      return alert;
    },

    // Alert from an event. A second insert for the same sourceEventId does nothing.
    async insertAlertOnce(alert) {
      const { id, ...rest } = alert;
      try {
        await alerts.updateOne({ sourceEventId: alert.sourceEventId }, { $setOnInsert: { _id: id, ...rest } }, { upsert: true });
      } catch (err) {
        if (err.code !== 11000) throw err; // a parallel upsert won the race
      }
    },

    async listAlerts({ userId, vin, limit = 100 }) {
      const filter = {};
      if (userId) filter.userId = userId;
      if (vin) filter.vin = vin;
      const docs = await alerts.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit).toArray();
      return docs.map(toAlert);
    },

    // Returns true when the alert exists and belongs to the user.
    async markRead(alertId, userId) {
      const r = await alerts.updateOne({ _id: alertId, userId }, { $set: { read: true } });
      return r.matchedCount === 1;
    },

    async deleteAlertsByVin(vin) { return (await alerts.deleteMany({ vin })).deletedCount; },
    async deleteAlertsByUser(userId) { return (await alerts.deleteMany({ userId })).deletedCount; },

    async upsertOwner(o) {
      await owners.updateOne(
        { _id: o.vin },
        { $set: { ownerUserId: o.ownerUserId, nickname: o.nickname, model: o.model, dataPackId: o.dataPackId, updatedAt: new Date() } },
        { upsert: true },
      );
    },
    async getOwner(vin) {
      const doc = await owners.findOne({ _id: vin });
      return doc ? { vin: doc._id, ownerUserId: doc.ownerUserId, nickname: doc.nickname, model: doc.model } : null;
    },
    async deleteOwner(vin) { return (await owners.deleteOne({ _id: vin })).deletedCount; },
    async deleteOwnersByUser(userId) { return (await owners.deleteMany({ ownerUserId: userId })).deletedCount; },

    async isProcessed(eventId) { return (await processed.countDocuments({ _id: eventId }, { limit: 1 })) > 0; },
    async markProcessed(eventId, meta) {
      await processed.updateOne({ _id: eventId }, { $setOnInsert: { ...meta, processedAt: new Date() } }, { upsert: true });
    },

    async countPack(packId) {
      const [a, o] = await Promise.all([alerts.countDocuments({ dataPackId: packId }), owners.countDocuments({ dataPackId: packId })]);
      return { alerts: a, vehicleOwners: o };
    },
    async deletePack(packId) {
      const [a, o] = await Promise.all([alerts.deleteMany({ dataPackId: packId }), owners.deleteMany({ dataPackId: packId })]);
      return { alerts: a.deletedCount, vehicleOwners: o.deletedCount };
    },

    async ping() { await db.command({ ping: 1 }); },
  };
}
