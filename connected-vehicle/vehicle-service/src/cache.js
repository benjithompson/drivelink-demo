// Redis db 1. A cache failure never fails a request: the service then asks the source.
import Redis from 'ioredis';

// status:<vin> is a hash: one field per scenario, value = the TSP state JSON. TTL 5 s on the whole hash.
const statusKey = (vin) => `vehicle-service:status:${vin}`;
const pinKey = (userId) => `vehicle-service:pin:${userId}`;

export function createRedisCache(url, { logger } = {}) {
  const redis = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    commandTimeout: 1000,
    connectTimeout: 2000,
    retryStrategy: (times) => Math.min(times * 200, 2000),
  });
  redis.on('error', (err) => logger?.debug({ msg: 'redis error', error: err.message }));
  return wrapCache(redis, logger);
}

export function wrapCache(redis, logger) {
  const safe = async (op, fn, fallback) => {
    try {
      return await fn();
    } catch (err) {
      logger?.warn({ msg: 'cache operation failed', op, error: err.message });
      return fallback;
    }
  };

  return {
    redis,
    async connect() {
      await safe('connect', () => redis.connect());
    },
    async ping() {
      return (await redis.ping()) === 'PONG';
    },
    async getState(vin, scenario) {
      const raw = await safe('getState', () => redis.hget(statusKey(vin), scenario || 'default'), null);
      return raw ? JSON.parse(raw) : null;
    },
    async setState(vin, scenario, state, ttlS) {
      await safe('setState', () =>
        redis.multi().hset(statusKey(vin), scenario || 'default', JSON.stringify(state)).expire(statusKey(vin), ttlS).exec(),
      );
    },
    async invalidateState(vin) {
      await safe('invalidateState', () => redis.del(statusKey(vin)));
    },
    async getPinDigest(userId) {
      return safe('getPinDigest', () => redis.get(pinKey(userId)), null);
    },
    async setPinDigest(userId, digest, ttlS) {
      await safe('setPinDigest', () => redis.set(pinKey(userId), digest, 'EX', ttlS));
    },
    async close() {
      await safe('close', () => redis.quit());
    },
  };
}

/** In-memory cache with the same interface. For unit tests. */
export function createMemoryCache() {
  const states = new Map();
  const pins = new Map();
  return {
    states,
    pins,
    async connect() {},
    async ping() {
      return true;
    },
    async getState(vin, scenario) {
      return states.get(`${vin}|${scenario || 'default'}`) ?? null;
    },
    async setState(vin, scenario, state) {
      states.set(`${vin}|${scenario || 'default'}`, state);
    },
    async invalidateState(vin) {
      for (const k of [...states.keys()]) if (k.startsWith(`${vin}|`)) states.delete(k);
    },
    async getPinDigest(userId) {
      return pins.get(userId) ?? null;
    },
    async setPinDigest(userId, digest) {
      pins.set(userId, digest);
    },
    async close() {},
  };
}
