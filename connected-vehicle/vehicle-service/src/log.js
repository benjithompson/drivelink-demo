// One JSON line per entry on stdout.
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

export function createLogger(service, { level = process.env.LOG_LEVEL ?? 'info', sink = process.stdout } = {}) {
  const min = LEVELS[level] ?? LEVELS.info;
  const write = (lvl, fields) => {
    if (LEVELS[lvl] < min) return;
    sink.write(JSON.stringify({ ts: new Date().toISOString(), level: lvl, service, ...fields }) + '\n');
  };
  return {
    debug: (fields) => write('debug', fields),
    info: (fields) => write('info', fields),
    warn: (fields) => write('warn', fields),
    error: (fields) => write('error', fields),
  };
}

export const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };
