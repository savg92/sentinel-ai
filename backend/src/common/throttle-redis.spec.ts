import { RedisThrottlerStorage } from './throttle-redis';

describe('RedisThrottlerStorage (memory fallback)', () => {
  it('counts within the window and blocks past the limit', async () => {
    process.env.SKIP_REDIS = '1';
    try {
      const storage = new RedisThrottlerStorage();
      expect((await storage.increment('k', 60_000, 2, 0)).isBlocked).toBe(false);
      expect((await storage.increment('k', 60_000, 2, 0)).isBlocked).toBe(false);
      const third = await storage.increment('k', 60_000, 2, 0);
      expect(third.totalHits).toBe(3);
      expect(third.isBlocked).toBe(false);
      const blocked = await storage.increment('k2', 60_000, 1, 60_000);
      expect(blocked.isBlocked).toBe(false);
      expect((await storage.increment('k2', 60_000, 1, 60_000)).isBlocked).toBe(true);
    } finally {
      delete process.env.SKIP_REDIS;
    }
  });
});
