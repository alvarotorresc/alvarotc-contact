import { describe, it, expect } from 'vitest';
import { createRateLimiter, hashIp } from '../src/rate-limit';

describe('createRateLimiter', () => {
  it('admits up to limit hits in the window and rejects the next', () => {
    const t = 0;
    const limiter = createRateLimiter({ limit: 3, windowMs: 1000, now: () => t });
    expect(limiter.hit('a')).toBe(true);
    expect(limiter.hit('a')).toBe(true);
    expect(limiter.hit('a')).toBe(true);
    expect(limiter.hit('a')).toBe(false);
    expect(limiter.hit('b')).toBe(true);
  });

  it('forgets hits older than the window', () => {
    let t = 0;
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: () => t });
    expect(limiter.hit('a')).toBe(true);
    expect(limiter.hit('a')).toBe(false);
    t = 1001;
    expect(limiter.hit('a')).toBe(true);
  });

  it('prunes stale keys so memory does not grow forever', () => {
    let t = 0;
    const limiter = createRateLimiter({ limit: 1, windowMs: 100, now: () => t });
    for (let i = 0; i < 50; i++) limiter.hit(`k${i}`);
    t = 10_000;
    limiter.hit('fresh');
    expect(limiter.size()).toBe(1);
  });
});

describe('hashIp', () => {
  it('is deterministic, salted and short', () => {
    const a = hashIp('203.0.113.7', 'salt');
    expect(a).toBe(hashIp('203.0.113.7', 'salt'));
    expect(a).not.toBe(hashIp('203.0.113.7', 'other'));
    expect(a).toHaveLength(16);
    expect(a).not.toContain('203');
  });
});
