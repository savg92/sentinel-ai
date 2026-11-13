import { Controller, Get, Inject, Injectable, Logger, Module, Optional, Query } from '@nestjs/common';
import { createHash } from 'crypto';
import { PRISMA, PRISMA_SYSTEM } from '../db/db.module';
import type { Prisma } from '../db/db.module';
import { DbModule } from '../db/db.module';
import { SiteId } from '../tenant/site-id';

/** Tamper-evidence chain: sha256 over the previous hash plus the canonical row. */
export function chainHash(prev: string | null, row: { at: string; action: string; targetType?: string; userId?: string; siteId?: string }): string {
  const canonical = `${prev ?? 'GENESIS'}|${row.at}|${row.action}|${row.targetType ?? ''}|${row.userId ?? ''}|${row.siteId ?? ''}`;
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

// Audit log from the first release (07-security.md §5); 1-year retention (05-data-model.md §4).
// M4: entries carry the owning site (05-data-model.md §6) so trails stay per-tenant.
@Injectable()
export class AuditService {
  private readonly log = new Logger(AuditService.name);
  private readonly memory: Array<{ action: string; targetType?: string; userId?: string; siteId?: string; at: string }> = [];
  private tail: Promise<string | null> = Promise.resolve(null);
  private booted = false;

  constructor(
    @Optional() @Inject(PRISMA) private readonly prisma: Prisma,
    @Optional() @Inject(PRISMA_SYSTEM) private readonly system?: Prisma,
  ) {}

  record(action: string, targetType?: string, userId?: string, siteId?: string) {
    const entry = { action, targetType, userId, siteId, at: new Date().toISOString() };
    this.memory.push(entry);
    // Serialized persist: the chain links each row to its predecessor, so
    // writes queue behind the tail instead of racing. Never breaks requests.
    this.tail = this.tail.then(async (prev) => {
      if (!this.prisma) return prev;
      try {
        if (!this.booted) {
          this.booted = true;
          const latest = await this.prisma.auditEntry.findFirst({ orderBy: { createdAt: 'desc' }, select: { entryHash: true } });
          if (latest?.entryHash) prev = latest.entryHash;
        }
        const hash = chainHash(prev, entry);
        await this.prisma.auditEntry.create({
          data: { action, targetType: targetType ?? null, userId: userId ?? null, siteId: siteId ?? null, prevHash: prev, entryHash: hash, createdAt: new Date(entry.at) },
        });
        return hash;
      } catch (err) {
        this.log.error(`audit persist failed: ${(err as Error).message}`);
        return prev;
      }
    });
    return entry;
  }

  async list(filters: { user?: string; action?: string; siteId?: string }) {
    if (!this.prisma) {
      return this.memory.filter(
        (e) =>
          (!filters.user || e.userId === filters.user) &&
          (!filters.action || e.action === filters.action) &&
          (!filters.siteId || !e.siteId || e.siteId === filters.siteId),
      );
    }
    const rows = await this.prisma.auditEntry.findMany({
      where: {
        ...(filters.user ? { userId: filters.user } : {}),
        ...(filters.action ? { action: filters.action } : {}),
        // Site-scoped views still include global entries (logins, user
        // administration) whose site_id is null — matching the in-memory path.
        ...(filters.siteId ? { OR: [{ siteId: filters.siteId }, { siteId: null }] } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map((r) => ({
      action: r.action,
      targetType: r.targetType ?? undefined,
      userId: r.userId ?? undefined,
      at: r.createdAt.toISOString(),
    }));
  }

  /** Recompute the whole chain; returns the first break, if any. */
  async verifyChain(): Promise<{ ok: boolean; checked: number; brokenAt?: string }> {
    // System-level read: integrity covers every site, so use the owner client.
    const db = this.system ?? this.prisma;
    if (!db) return { ok: true, checked: 0 };
    const rows = await db.auditEntry.findMany({ orderBy: { createdAt: 'asc' }, take: 100000 });
    let prev: string | null = null;
    let checked = 0;
    for (const r of rows) {
      if (!r.entryHash) continue;
      const at = r.createdAt.toISOString();
      const expected = chainHash(prev, { at, action: r.action, targetType: r.targetType ?? undefined, userId: r.userId ?? undefined, siteId: r.siteId ?? undefined });
      if (expected !== r.entryHash) return { ok: false, checked, brokenAt: r.id };
      prev = r.entryHash;
      checked += 1;
    }
    return { ok: true, checked };
  }

  /** Test hook: wait for the persist queue to drain. */
  async drain(): Promise<void> {
    await this.tail;
  }
}

@Controller('audit-log')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get() list(@SiteId() siteId: string, @Query('user') user?: string, @Query('action') action?: string) {
    return this.audit.list({ user, action, siteId });
  }

  @Get('verify') verify() {
    return this.audit.verifyChain();
  }
}

@Module({
  imports: [DbModule],
  controllers: [AuditController],
  providers: [AuditService, { provide: 'AUDIT_SERVICE', useExisting: AuditService }],
  exports: [AuditService, 'AUDIT_SERVICE'],
})
export class AuditModule {}
