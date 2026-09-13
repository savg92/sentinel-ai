import { Body, Controller, Delete, Get, Inject, Injectable, Module, Optional, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { IsBoolean, IsInt, IsOptional, IsString, Min } from 'class-validator';
import type { Rule as RuleRow } from '@prisma/client';
import { AuditService } from '../audit/audit.module';
import { AuditModule } from '../audit/audit.module';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';
import { DbModule } from '../db/db.module';
import { isUuid } from '../common/uuid';
import { SiteId } from '../tenant/site-id';
import { RequireCapability, siteForbidden } from '../tenant/tenant.module';
import type { RuleLike } from './rule-eval';

const toTime = (d: Date | null): string | null => {
  if (!d) return null;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
};

const fromTime = (t: string): Date => new Date(`1970-01-01T${t.length === 5 ? `${t}:00` : t}Z`);

const toRule = (r: RuleRow): RuleLike & { name: string } => ({
  id: r.id,
  name: r.name,
  cameraId: r.cameraId,
  zoneId: r.zoneId,
  objectType: r.objectType,
  timeStart: toTime(r.timeStart),
  timeEnd: toTime(r.timeEnd),
  minThreatScore: r.minThreatScore,
  enabled: r.enabled,
});

class CreateRuleDto {
  @IsString() name!: string;
  @IsString() @IsOptional() cameraId?: string;
  @IsString() @IsOptional() zoneId?: string;
  @IsString() @IsOptional() siteId?: string;
  @IsString() objectType!: string;
  @IsString() @IsOptional() timeStart?: string;
  @IsString() @IsOptional() timeEnd?: string;
  @IsInt() @Min(0) @IsOptional() minThreatScore?: number;
}

@Injectable()
export class RulesService {
  private readonly memory = new Map<string, RuleLike & { name: string }>();
  private readonly memoryMatches = new Map<string, Array<{ ruleId: string; matchedAt: string }>>();

  constructor(@Optional() @Inject(PRISMA) private readonly prisma: Prisma) {}

  async list(filters: { camera?: string; zone?: string; enabled?: string; siteId?: string }): Promise<Array<RuleLike & { name: string }>> {
    if (!this.prisma) {
      return [...this.memory.values()].filter(
        (r) =>
          (!filters.camera || r.cameraId === filters.camera) &&
          (!filters.zone || r.zoneId === filters.zone) &&
          (filters.enabled === undefined || String(r.enabled) === filters.enabled) &&
          (!filters.siteId || !(r as { siteId?: string }).siteId || (r as { siteId?: string }).siteId === filters.siteId),
      );
    }
    return (
      await this.prisma.rule.findMany({
        where: {
          ...(filters.camera ? { cameraId: filters.camera } : {}),
          ...(filters.zone ? { zoneId: filters.zone } : {}),
          ...(filters.enabled !== undefined ? { enabled: filters.enabled === 'true' } : {}),
          ...(filters.siteId ? { siteId: filters.siteId } : {}),
        },
      })
    ).map(toRule);
  }

  async enabledRules(): Promise<Array<RuleLike & { name: string }>> {
    if (!this.prisma) return [...this.memory.values()].filter((r) => r.enabled);
    return (await this.prisma.rule.findMany({ where: { enabled: true } })).map(toRule);
  }

  private async checkSite(id: string, siteId?: string): Promise<void> {
    if (!siteId || !isUuid(id)) return;
    if (this.prisma) {
      const row = await this.prisma.rule.findUnique({ where: { id } });
      if (row && row.siteId && row.siteId !== siteId) siteForbidden();
      return;
    }
    const cur = this.memory.get(id) as ({ siteId?: string } | undefined);
    if (cur?.siteId && cur.siteId !== siteId) siteForbidden();
  }

  async create(dto: CreateRuleDto, siteId?: string): Promise<RuleLike & { name: string }> {
    // Rule definitions are database-backed config, never hardcoded (FR-RES-04).
    if (this.prisma) {
      return toRule(
        await this.prisma.rule.create({
          data: {
            name: dto.name,
            cameraId: dto.cameraId ?? null,
            zoneId: dto.zoneId ?? null,
            siteId: dto.siteId ?? siteId ?? null,
            objectType: dto.objectType,
            timeStart: dto.timeStart ? fromTime(dto.timeStart) : null,
            timeEnd: dto.timeEnd ? fromTime(dto.timeEnd) : null,
            minThreatScore: dto.minThreatScore ?? 0,
          },
        }),
      );
    }
    const rule = { id: `rule_${Date.now()}`, name: dto.name, cameraId: dto.cameraId ?? null, zoneId: dto.zoneId ?? null, siteId: dto.siteId ?? siteId ?? null, objectType: dto.objectType, timeStart: dto.timeStart ?? null, timeEnd: dto.timeEnd ?? null, minThreatScore: dto.minThreatScore ?? 0, enabled: true };
    this.memory.set(rule.id, rule);
    return rule;
  }

  async update(id: string, dto: Partial<CreateRuleDto>, siteId?: string): Promise<(RuleLike & { name: string }) | null> {
    await this.checkSite(id, siteId);
    if (this.prisma) {
      try {
        return toRule(
          await this.prisma.rule.update({
            where: { id },
            data: {
              ...(dto.name ? { name: dto.name } : {}),
              ...(dto.objectType ? { objectType: dto.objectType } : {}),
              ...(dto.cameraId !== undefined ? { cameraId: dto.cameraId ?? null } : {}),
              ...(dto.zoneId !== undefined ? { zoneId: dto.zoneId ?? null } : {}),
              ...(dto.minThreatScore !== undefined ? { minThreatScore: dto.minThreatScore } : {}),
            },
          }),
        );
      } catch {
        return null;
      }
    }
    const cur = this.memory.get(id);
    if (!cur) return null;
    const next = { ...cur, ...dto, id };
    this.memory.set(id, next);
    return next;
  }

  async setEnabled(id: string, enabled: boolean, siteId?: string) {
    await this.checkSite(id, siteId);
    if (this.prisma) {
      try {
        return toRule(await this.prisma.rule.update({ where: { id }, data: { enabled } }));
      } catch {
        return null;
      }
    }
    const cur = this.memory.get(id);
    if (!cur) return null;
    cur.enabled = enabled;
    return cur;
  }

  async remove(id: string, siteId?: string) {
    await this.checkSite(id, siteId);
    if (this.prisma) await this.prisma.rule.delete({ where: { id } }).catch(() => null);
    else this.memory.delete(id);
    return { id, deleted: true };
  }

  /** Persist a durable RuleMatchedEvent (FR-RES-03). */
  async recordMatch(eventId: string, ruleId: string): Promise<void> {
    if (this.prisma) {
      await this.prisma.ruleMatch.create({ data: { eventId, ruleId } });
      return;
    }
    const list = this.memoryMatches.get(eventId) ?? [];
    list.push({ ruleId, matchedAt: new Date().toISOString() });
    this.memoryMatches.set(eventId, list);
  }

  async matchesFor(eventId: string): Promise<Array<{ ruleId: string; ruleName: string | null; matchedAt: string }>> {
    if (this.prisma) {
      const rows = await this.prisma.ruleMatch.findMany({ where: { eventId }, orderBy: { matchedAt: 'desc' }, take: 20 });
      const out = [];
      for (const row of rows) {
        const rule = await this.prisma.rule.findUnique({ where: { id: row.ruleId } });
        out.push({ ruleId: row.ruleId, ruleName: rule?.name ?? null, matchedAt: row.matchedAt.toISOString() });
      }
      return out;
    }
    const list = this.memoryMatches.get(eventId) ?? [];
    return list.map((m) => ({ ruleId: m.ruleId, ruleName: this.memory.get(m.ruleId)?.name ?? null, matchedAt: m.matchedAt }));
  }
}

class EnableDto {
  @IsBoolean() enabled!: boolean;
}

@Controller('rules')
export class RulesController {
  constructor(
    private readonly rules: RulesService,
    private readonly audit: AuditService,
  ) {}

  @Get() list(@SiteId() siteId: string, @Query('camera') camera?: string, @Query('zone') zone?: string, @Query('enabled') enabled?: string) {
    return this.rules.list({ camera, zone, enabled, siteId });
  }

  @Post()
  @RequireCapability('rules.manage')
  async create(@SiteId() siteId: string, @Body() dto: CreateRuleDto) {
    const rule = await this.rules.create(dto, siteId);
    this.audit.record('rule.create', 'rule', undefined, siteId);
    return rule;
  }

  @Put(':id')
  @RequireCapability('rules.manage')
  async update(@SiteId() siteId: string, @Param('id') id: string, @Body() dto: Partial<CreateRuleDto>) {
    const rule = await this.rules.update(id, dto, siteId);
    this.audit.record('rule.update', 'rule', undefined, siteId);
    return rule;
  }

  @Patch(':id/enable')
  @RequireCapability('rules.manage')
  async setEnabled(@SiteId() siteId: string, @Param('id') id: string, @Body() dto: EnableDto) {
    const rule = await this.rules.setEnabled(id, dto.enabled, siteId);
    this.audit.record('rule.enable', 'rule', undefined, siteId);
    return rule;
  }

  @Delete(':id')
  @RequireCapability('rules.manage')
  async remove(@SiteId() siteId: string, @Param('id') id: string) {
    const res = await this.rules.remove(id, siteId);
    this.audit.record('rule.delete', 'rule', undefined, siteId);
    return res;
  }
}

@Module({ imports: [DbModule, AuditModule], controllers: [RulesController], providers: [RulesService], exports: [RulesService] })
export class RulesModule {}
