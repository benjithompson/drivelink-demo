// Row and upstream shapes -> API shapes.

export const COMMAND_TYPES = ['LOCK', 'UNLOCK', 'START', 'STOP', 'HORN_LIGHTS', 'LIGHTS', 'CHARGE_START', 'CHARGE_STOP'];
export const FINAL_STATUSES = new Set(['SUCCEEDED', 'FAILED']);
export const COMMAND_REASONS = new Set(['WAKING', 'DOOR_OPEN', 'HOOD_OPEN', 'ENGINE_RUNNING', 'KEY_IN_VEHICLE', 'LOW_BATTERY', 'UNKNOWN']);

const iso = (d) => (d instanceof Date ? d.toISOString() : d == null ? undefined : new Date(d).toISOString());
const dropNull = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== null && v !== undefined));

export function publicVehicle(row) {
  return dropNull({
    vin: row.vin,
    nickname: row.nickname,
    model: row.model,
    trim: row.trim,
    year: row.year,
    color: row.color,
    powertrain: row.powertrain,
    imageKey: row.image_key,
  });
}

export function internalVehicle(row) {
  return {
    ...publicVehicle(row),
    ownerUserId: row.owner_user_id,
    enrolledAt: iso(row.enrolled_at),
    dataPackId: row.data_pack_id ?? null,
  };
}

export function publicCommand(row) {
  return dropNull({
    commandId: row.command_id,
    type: row.type,
    status: row.status,
    reason: row.reason,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  });
}

export function commandHistoryItem(row) {
  return {
    ...publicCommand(row),
    vin: row.vin,
    ownerUserId: row.owner_user_id,
    actor: row.actor,
    pollCount: row.poll_count,
    tspCommandId: row.tsp_command_id,
    completedAt: iso(row.completed_at) ?? null,
    dataPackId: row.data_pack_id ?? null,
  };
}

export function publicTrip(row) {
  return {
    id: row.trip_id,
    startedAt: iso(row.started_at),
    endedAt: iso(row.ended_at),
    distanceMi: row.distance_mi,
    durationMin: row.duration_min,
    avgMph: row.avg_mph,
    efficiency: row.efficiency,
    efficiencyUnit: row.efficiency_unit,
  };
}

/**
 * Maps a TSP command poll answer to the contract status and reason.
 * TSP QUEUED or PENDING -> PENDING (the command left the QUEUED state when the first poll reached the TSP).
 * FAILED without a known reason -> reason UNKNOWN. Unknown TSP statuses count as PENDING.
 */
export function mapTspCommand(tsp) {
  const status = String(tsp.status ?? '').toUpperCase();
  const reason = tsp.reason ? String(tsp.reason).toUpperCase() : null;
  if (status === 'SUCCEEDED') return { status: 'SUCCEEDED', reason: null };
  if (status === 'FAILED') return { status: 'FAILED', reason: reason && COMMAND_REASONS.has(reason) && reason !== 'WAKING' ? reason : 'UNKNOWN' };
  return { status: 'PENDING', reason: reason === 'WAKING' ? 'WAKING' : null };
}
