// One JSON line per log record on stdout (ARCHITECTURE.md section 2).
export function createLogger(service, { write = (line) => process.stdout.write(line + '\n') } = {}) {
  const emit = (level, fields) => {
    write(JSON.stringify({ ts: new Date().toISOString(), level, service, ...fields }));
  };
  return {
    info: (fields) => emit('info', fields),
    warn: (fields) => emit('warn', fields),
    error: (fields) => emit('error', fields),
  };
}

// Routes kafkajs log records into the JSON logger.
export function kafkaLogCreator(logger) {
  return () => ({ level, log }) => {
    const { message, timestamp, logger: _l, ...rest } = log;
    const fn = level <= 1 ? logger.error : level === 2 ? logger.warn : logger.info;
    fn({ msg: `kafka: ${message}`, ...rest });
  };
}
