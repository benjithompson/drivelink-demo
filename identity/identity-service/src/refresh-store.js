// Opaque refresh tokens in Redis db 0. Each token is good for one refresh (rotation).
import { randomBytes } from 'node:crypto';

const TOKEN_KEY = (token) => `identity:refresh:${token}`;
const USER_KEY = (userId) => `identity:user-refresh:${userId}`;

export function newRefreshToken() {
  return `rt-${randomBytes(32).toString('base64url')}`;
}

export function createRefreshStore(redis, { ttlSec }) {
  return {
    async issue(userId) {
      const token = newRefreshToken();
      await redis
        .multi()
        .set(TOKEN_KEY(token), userId, 'EX', ttlSec)
        .sadd(USER_KEY(userId), token)
        .expire(USER_KEY(userId), ttlSec)
        .exec();
      return token;
    },

    // Returns the userId and removes the token (atomic GETDEL), or null when the token is unknown or expired.
    async consume(token) {
      if (typeof token !== 'string' || !token.startsWith('rt-')) return null;
      const userId = await redis.getdel(TOKEN_KEY(token));
      if (userId) await redis.srem(USER_KEY(userId), token);
      return userId ?? null;
    },

    // Removes all refresh tokens of a user. Returns the number of tokens removed.
    async revokeUser(userId) {
      const tokens = await redis.smembers(USER_KEY(userId));
      const pipeline = redis.multi();
      for (const t of tokens) pipeline.del(TOKEN_KEY(t));
      pipeline.del(USER_KEY(userId));
      const results = await pipeline.exec();
      return results.slice(0, tokens.length).reduce((n, [, v]) => n + (v ?? 0), 0);
    },

    async ping() {
      await redis.ping();
    },
  };
}
