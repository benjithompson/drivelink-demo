// Activity log: the agent actions of this browser tab (sessionStorage). Sign-out clears it.
// The audit record is in the CRM case notes and the care-bff logs.
import { useSyncExternalStore } from 'react';

export type Outcome = 'OK' | 'FAILED' | 'PENDING';

export interface ActivityEntry {
  id: string;
  ts: string;
  action: 'SIGN_IN' | 'COMMAND_LOCK' | 'COMMAND_UNLOCK' | 'CHARGE_LIMITS' | 'BOOK_SERVICE' | 'LOG_CASE' | string;
  outcome: Outcome;
  customerId?: string;
  customerName?: string;
  vin?: string;
  detail?: string;
  correlationId?: string;
}

const KEY = 'careNext.activity';
const listeners = new Set<() => void>();
let cache: ActivityEntry[] | null = null;

function read(): ActivityEntry[] {
  if (cache) return cache;
  try {
    cache = JSON.parse(sessionStorage.getItem(KEY) || '[]') as ActivityEntry[];
  } catch {
    cache = [];
  }
  return cache;
}

function write(list: ActivityEntry[]): void {
  cache = list.slice(0, 200);
  try {
    sessionStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* storage full or blocked: the log is best effort */
  }
  listeners.forEach((fn) => fn());
}

export const activity = {
  list: read,
  add(entry: Omit<ActivityEntry, 'id' | 'ts'>): string {
    const rec: ActivityEntry = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, ts: new Date().toISOString(), ...entry };
    write([rec, ...read()]);
    return rec.id;
  },
  update(id: string, patch: Partial<ActivityEntry>): void {
    write(read().map((e) => (e.id === id ? { ...e, ...patch } : e)));
  },
  clear(): void {
    write([]);
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Tests only. */
  reset(): void {
    cache = null;
  },
};

export function useActivity(): ActivityEntry[] {
  return useSyncExternalStore(activity.subscribe, activity.list, activity.list);
}

export const ACTION_LABEL: Record<string, string> = {
  SIGN_IN: 'Signed in',
  COMMAND_LOCK: 'Lock command',
  COMMAND_UNLOCK: 'Unlock command',
  CHARGE_LIMITS: 'Charge limits changed',
  BOOK_SERVICE: 'Service booked',
  LOG_CASE: 'CRM case logged',
};
