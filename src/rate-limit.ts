import { createHash } from 'node:crypto';

export interface RateLimiterOptions {
  limit: number;
  windowMs: number;
  now: () => number;
}

export interface RateLimiter {
  hit(key: string): boolean;
  size(): number;
}

export function createRateLimiter({ limit, windowMs, now }: RateLimiterOptions): RateLimiter {
  const hits = new Map<string, number[]>();

  function prune(current: number): void {
    for (const [key, times] of hits) {
      const fresh = times.filter((t) => current - t < windowMs);
      if (fresh.length === 0) hits.delete(key);
      else hits.set(key, fresh);
    }
  }

  return {
    hit(key) {
      const current = now();
      prune(current);
      const times = hits.get(key) ?? [];
      if (times.length >= limit) return false;
      times.push(current);
      hits.set(key, times);
      return true;
    },
    size() {
      return hits.size;
    },
  };
}

export function hashIp(ip: string, salt: string): string {
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 16);
}
