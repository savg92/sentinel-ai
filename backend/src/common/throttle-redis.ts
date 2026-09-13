import { Injectable, Logger, Module } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';

interface ThrottlerRecord {
  totalHits: number;
  timeToExpire: number;
  isBlocked: boolean;
  timeToBlockExpire: number;
}
import Redis from 'ioredis';
import { readSecret } from './secrets';

/**
 * Redis-backed throttler storage so limits hold across replicas and
 * restarts. Falls back to process memory when Redis is unreachable
 * (SKIP_REDIS, dev, tests) — same single-process semantics as before.
 */
@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly log = new Logger(RedisThrottlerStorage.name);
  private redis: Redis | null = null;
  private readonly memory = new Map<string, { hits: number; expiresAt: number; blockedUntil: number }>();
  private warned = false;

  constructor() {
    if (process.env.SKIP_REDIS === '1') return;
    const url = readSecret('REDIS_URL', '');
    if (!url) return;
    try {
      this.redis = new Redis(url, { maxRetriesPerRequest: 2, enableOfflineQueue: false });
      this.redis.on('error', () => {
        if (!this.warned) {
          this.warned = true;
          this.log.warn('redis throttler unreachable — using process memory');
        }
        this.redis?.disconnect();
        this.redis = null;
      });
    } catch {
      this.redis = null;
    }
  }

  async increment(key: string, ttl: number, limit: number, blockDuration: number): Promise<ThrottlerRecord> {
    if (this.redis) {
      try {
        return await this.redisIncrement(key, ttl, limit, blockDuration);
      } catch {
        this.redis = null;
      }
    }
    return this.memoryIncrement(key, ttl, limit, blockDuration);
  }

  private async redisIncrement(key: string, ttl: number, limit: number, blockDuration: number): Promise<ThrottlerRecord> {
    const redis = this.redis as Redis;
    const now = Date.now();
    const blocked = Number((await redis.get(`throttle:block:${key}`)) ?? 0);
    if (blocked > now) {
      const ttlMs = Number(await redis.pttl(`throttle:count:${key}`));
      return { totalHits: limit + 1, timeToExpire: Math.max(0, ttlMs), isBlocked: true, timeToBlockExpire: Math.max(0, blocked - now) };
    }
    const count = await redis.incr(`throttle:count:${key}`);
    if (count === 1) await redis.pexpire(`throttle:count:${key}`, ttl);
    const timeToExpire = Number(await redis.pttl(`throttle:count:${key}`));
    if (count > limit && blockDuration > 0) {
      await redis.set(`throttle:block:${key}`, String(now + blockDuration), 'PX', blockDuration);
      return { totalHits: count, timeToExpire: Math.max(0, timeToExpire), isBlocked: true, timeToBlockExpire: blockDuration };
    }
    return { totalHits: count, timeToExpire: Math.max(0, timeToExpire), isBlocked: false, timeToBlockExpire: 0 };
  }

  private memoryIncrement(key: string, ttl: number, limit: number, blockDuration: number): ThrottlerRecord {
    const now = Date.now();
    const cur = this.memory.get(key) ?? { hits: 0, expiresAt: now + ttl, blockedUntil: 0 };
    if (cur.expiresAt <= now) {
      cur.hits = 0;
      cur.expiresAt = now + ttl;
      cur.blockedUntil = 0;
    }
    cur.hits += 1;
    if (cur.hits > limit && blockDuration > 0 && cur.blockedUntil <= now) cur.blockedUntil = now + blockDuration;
    this.memory.set(key, cur);
    return {
      totalHits: cur.hits,
      timeToExpire: Math.max(0, cur.expiresAt - now),
      isBlocked: cur.blockedUntil > now,
      timeToBlockExpire: Math.max(0, cur.blockedUntil - now),
    };
  }
}

@Module({ providers: [RedisThrottlerStorage], exports: [RedisThrottlerStorage] })
export class ThrottlerStorageModule {}
