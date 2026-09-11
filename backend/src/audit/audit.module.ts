import { Controller, Get, Injectable, Module, Query } from '@nestjs/common';

// Audit log from the first release (07-security.md §5); 1-year retention (05-data-model.md §4).
@Injectable()
export class AuditService {
  private readonly entries: Array<{ action: string; targetType?: string; userId?: string; at: string }> = [];

  record(action: string, targetType?: string, userId?: string) {
    const entry = { action, targetType, userId, at: new Date().toISOString() };
    this.entries.push(entry);
    return entry;
  }

  list(filters: { user?: string; action?: string }) {
    return this.entries.filter(
      (e) => (!filters.user || e.userId === filters.user) && (!filters.action || e.action === filters.action),
    );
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
