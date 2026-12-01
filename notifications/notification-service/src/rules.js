// Event to alert rules (ARCHITECTURE.md section 4, notification-service table).
// planFor() is pure: it turns one event envelope into a list of store actions.
import { randomBytes } from 'node:crypto';

export const TOPICS = ['vehicle.lifecycle.v1', 'vehicle.command.v1', 'aftersales.service-request.v1', 'identity.customer.v1'];

export function newAlertId() {
  return `alr-${randomBytes(6).toString('hex')}`;
}

function occurredAt(env) {
  const t = Date.parse(env.occurredAt);
  return Number.isNaN(t) ? new Date() : new Date(t);
}

function alertAction(env, ownerUserId, vin, fields) {
  if (!ownerUserId) return { kind: 'skip', reason: 'no owner for the alert' };
  return {
    kind: 'alert',
    alert: {
      userId: ownerUserId,
      vin: vin ?? null,
      ...fields,
      createdAt: occurredAt(env),
      read: false,
      dataPackId: env.dataPackId ?? null,
      sourceEventId: env.eventId,
    },
  };
}

// owner = the owner projection row of the VIN, or null.
export function planFor(env, owner = null) {
  const d = env.data ?? {};
  switch (env.type) {
    case 'VehicleEnrolled':
      if (!d.vin) return [{ kind: 'skip', reason: 'no vin' }];
      return [{
        kind: 'upsertOwner',
        owner: {
          vin: d.vin,
          ownerUserId: d.ownerUserId ?? null,
          nickname: d.nickname ?? null,
          model: d.model ?? null,
          dataPackId: env.dataPackId ?? null,
        },
      }];

    case 'VehicleUnenrolled':
      if (!d.vin) return [{ kind: 'skip', reason: 'no vin' }];
      return [{ kind: 'deleteAlertsByVin', vin: d.vin }, { kind: 'deleteOwner', vin: d.vin }];

    case 'CommandCompleted': {
      const userId = d.ownerUserId ?? owner?.ownerUserId;
      const name = d.nickname || owner?.nickname || owner?.model || d.vin;
      if (d.type === 'UNLOCK' && d.status === 'SUCCEEDED') {
        return [alertAction(env, userId, d.vin, {
          type: 'DOOR_UNLOCKED', severity: 'INFO', title: 'Vehicle unlocked', body: `${name} was unlocked.`,
        })];
      }
      if (d.status === 'FAILED' && d.reason === 'DOOR_OPEN') {
        return [alertAction(env, userId, d.vin, {
          type: 'DOOR_OPEN', severity: 'WARN', title: 'Command failed', body: `${name}: a door is open.`,
        })];
      }
      return [{ kind: 'skip', reason: 'no rule for this command result' }];
    }

    case 'ServiceRequestConfirmed':
      return [alertAction(env, d.ownerUserId ?? owner?.ownerUserId, d.vin, {
        type: 'SERVICE_DUE', severity: 'INFO', title: 'Service appointment confirmed', body: `${d.date} at ${d.dealerName}.`,
      })];

    case 'CustomerDeleted':
      if (!d.userId) return [{ kind: 'skip', reason: 'no userId' }];
      return [{ kind: 'deleteAlertsByUser', userId: d.userId }, { kind: 'deleteOwnersByUser', userId: d.userId }];

    default:
      // VehicleEnrolled alerts, ServiceRequestDeclined, CustomerRegistered and unknown types make no alert.
      return [{ kind: 'skip', reason: `no rule for ${env.type}` }];
  }
}

// Applies one event. Idempotent on eventId. Returns 'duplicate', 'invalid' or 'applied'.
export async function applyEvent(store, env) {
  if (!env || typeof env !== 'object' || typeof env.eventId !== 'string' || typeof env.type !== 'string') return 'invalid';
  if (await store.isProcessed(env.eventId)) return 'duplicate';
  const vin = env.data?.vin;
  const needsOwner = (env.type === 'CommandCompleted' || env.type === 'ServiceRequestConfirmed') && vin;
  const owner = needsOwner ? await store.getOwner(vin) : null;
  for (const action of planFor(env, owner)) {
    switch (action.kind) {
      case 'upsertOwner': await store.upsertOwner(action.owner); break;
      case 'alert': await store.insertAlertOnce({ id: newAlertId(), ...action.alert }); break;
      case 'deleteAlertsByVin': await store.deleteAlertsByVin(action.vin); break;
      case 'deleteOwner': await store.deleteOwner(action.vin); break;
      case 'deleteAlertsByUser': await store.deleteAlertsByUser(action.userId); break;
      case 'deleteOwnersByUser': await store.deleteOwnersByUser(action.userId); break;
      default: break;
    }
  }
  // Mark the event after the work. A crash before this line repeats the work; insertAlertOnce keeps that safe.
  await store.markProcessed(env.eventId, { type: env.type, dataPackId: env.dataPackId ?? null });
  return 'applied';
}
