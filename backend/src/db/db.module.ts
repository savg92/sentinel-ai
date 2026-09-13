import { Logger, Module } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { readSecret } from '../common/secrets';

export const PRISMA = 'PRISMA';
export type Prisma = PrismaClient | null;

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
  providers: [{ provide: PRISMA, useFactory: () => createPrisma() }],
  exports: [PRISMA],
})
export class DbModule {}
