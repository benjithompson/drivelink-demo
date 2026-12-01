// Activity log: the agent actions of this browser session (sessionStorage, cleared at sign-out).

const KEY = 'care.activity';
const listeners = new Set();

function read() {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) || '[]');
  } catch {
    return [];
  }
}

function write(list) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(list.slice(0, 200)));
  } catch {
    /* storage full or blocked: the log is best effort */
  }
  for (const fn of listeners) fn(list);
}

export const activity = {
  list: read,
  /** entry: {action, outcome: "OK"|"FAILED"|"PENDING", customerId?, customerName?, vin?, detail, correlationId?} */
  add(entry) {
    const rec = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, ts: new Date().toISOString(), ...entry };
    write([rec, ...read()]);
    return rec.id;
  },
  update(id, patch) {
    write(read().map((e) => (e.id === id ? { ...e, ...patch } : e)));
  },
  clear() {
    write([]);
  },
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
