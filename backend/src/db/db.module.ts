import { Logger, Module } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';
import { PrismaClient } from '@prisma/client';
import { readSecret } from '../common/secrets';

export const PRISMA = 'PRISMA';
export type Prisma = PrismaClient | null;

/** Owner connection for explicit cross-site system reads (health presence,
 *  site roster, audit verification). Scoped tenant reads always use PRISMA. */
export const PRISMA_SYSTEM = 'PRISMA_SYSTEM';

/** Ambient transaction client for the current request/work unit, if any. */
export const txStore = new AsyncLocalStorage<PrismaClient>();

/**
 * Provides a connected PrismaClient, or null when SKIP_DB=1 / DATABASE_URL is
 * missing / Postgres is unreachable. Null = degraded in-memory mode; every
 * service must handle both (the API still boots so health stays observable).
 */
async function createPrisma(log = new Logger('Database')): Promise<Prisma> {
  if (process.env.SKIP_DB === '1') {
    log.warn('SKIP_DB=1 — running without Postgres (in-memory stores)');
    return null;
  }
  const appUrl = readSecret('DATABASE_URL_APP', '');
  const url = appUrl || readSecret('DATABASE_URL', '');
  if (!url) {
    log.warn('no DATABASE_URL — running without Postgres (in-memory stores)');
    return null;
  }
  process.env.DATABASE_URL = url; // Prisma reads env, not _FILE secrets.
  const client = new PrismaClient();
  try {
    await client.$connect();
    log.log(`postgres connected (prisma, ${appUrl ? 'restricted sentinel_api role — RLS enforced' : 'owner connection — RLS bypassed, see restricted-role.sql'})`);
    return client;
  } catch (err) {
    log.error(`postgres unreachable — degraded mode: ${(err as Error).message}`);
    return null;
  }
}

@Module({
  providers: [
    {
      provide: PRISMA,
      useFactory: async () => {
        const client = await createPrisma();
        if (!client) return null;
        return new Proxy(client, {
          get: (target, prop) => {
            const scoped = txStore.getStore() ?? target;
            const value = (scoped as unknown as Record<string | symbol, unknown>)[prop];
            return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(scoped) : value;
          },
        }) as unknown as Prisma;
      },
    },
    {
      provide: PRISMA_SYSTEM,
      useFactory: async () => {
        const url = readSecret('DATABASE_URL', '');
        if (!url) return null;
        process.env.DATABASE_URL = url;
        const client = new PrismaClient();
        try {
          await client.$connect();
          return client;
        } catch {
          return null;
        }
      },
    },
  ],
  exports: [PRISMA, PRISMA_SYSTEM],
})
export class DbModule {}
