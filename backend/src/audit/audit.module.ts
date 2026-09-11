import { Controller, Get, Inject, Injectable, Logger, Module, Optional, Query } from '@nestjs/common';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';

// Audit log from the first release (07-security.md §5); 1-year retention (05-data-model.md §4).
@Injectable()
export class AuditService {
  private readonly log = new Logger(AuditService.name);
  private readonly memory: Array<{ action: string; targetType?: string; userId?: string; at: string }> = [];

  constructor(@Optional() @Inject(PRISMA) private readonly prisma: Prisma) {}

  record(action: string, targetType?: string, userId?: string) {
    const entry = { action, targetType, userId, at: new Date().toISOString() };
    this.memory.push(entry);
    // Fire-and-forget persist: audit must never break the request path.
    if (this.prisma) {
      void this.prisma.auditEntry
        .create({ data: { action, targetType: targetType ?? null, userId: userId ?? null } })
        .catch((err: Error) => this.log.error(`audit persist failed: ${err.message}`));
    }
    return entry;
  }

  async list(filters: { user?: string; action?: string }) {
    if (!this.prisma) {
      return this.memory.filter(
        (e) => (!filters.user || e.userId === filters.user) && (!filters.action || e.action === filters.action),
      );
    }
    const rows = await this.prisma.auditEntry.findMany({
      where: {
        ...(filters.user ? { userId: filters.user } : {}),
        ...(filters.action ? { action: filters.action } : {}),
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
}

@Controller('audit-log')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get() list(@Query('user') user?: string, @Query('action') action?: string) {
    return this.audit.list({ user, action });
  }
}

@Module({ controllers: [AuditController], providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
