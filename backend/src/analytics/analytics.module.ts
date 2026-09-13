import { Controller, Get, Inject, Injectable, Module, Optional } from '@nestjs/common';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';
import { DbModule } from '../db/db.module';
import { SiteId } from '../tenant/site-id';

export interface TrendPoint {
  day: string;
  events: number;
  avgThreat: number;
}

export interface CameraStat {
  cameraId: string;
  name: string;
  events: number;
  avgThreat: number;
}

export interface ZoneStat {
  zoneId: string;
  name: string;
  cameraId: string;
  rules: number;
  threatMultiplier: number;
}

export function trendByDay(rows: Array<{ startTime: Date; threatScore: number }>): TrendPoint[] {
  const days = new Map<string, { events: number; total: number }>();
  for (const r of rows) {
    const day = r.startTime.toISOString().slice(0, 10);
    const cur = days.get(day) ?? { events: 0, total: 0 };
    cur.events += 1;
    cur.total += r.threatScore;
    days.set(day, cur);
  }
  return [...days.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, v]) => ({ day, events: v.events, avgThreat: Math.round((v.total / v.events) * 10) / 10 }));
}

@Injectable()
export class AnalyticsService {
  constructor(@Optional() @Inject(PRISMA) private readonly prisma: Prisma) {}

  async summary(siteId?: string) {
    if (!this.prisma) return { trend: [], byCamera: [], zones: [], totals: { events: 0, avgThreat: 0 } };
    const cams = await this.prisma.camera.findMany({
      where: siteId ? { siteId } : {},
      select: { id: true, name: true },
    });
    const cameraIds = cams.map((c) => c.id);
    const names = new Map(cams.map((c) => [c.id, c.name]));
    const since = new Date(Date.now() - 14 * 86400_000);
    const rows = await this.prisma.persistedEvent.findMany({
      where: { cameraId: { in: cameraIds }, startTime: { gte: since } },
      select: { cameraId: true, threatScore: true, startTime: true },
      take: 5000,
    });
    const byCameraMap = new Map<string, { events: number; total: number }>();
    for (const r of rows) {
      const cur = byCameraMap.get(r.cameraId) ?? { events: 0, total: 0 };
      cur.events += 1;
      cur.total += r.threatScore;
      byCameraMap.set(r.cameraId, cur);
    }
    const byCamera: CameraStat[] = [...byCameraMap.entries()].map(([cameraId, v]) => ({
      cameraId,
      name: names.get(cameraId) ?? cameraId,
      events: v.events,
      avgThreat: Math.round((v.total / v.events) * 10) / 10,
    }));
    const zones = await this.prisma.zone.findMany({ where: { cameraId: { in: cameraIds } } });
    const rules = await this.prisma.rule.findMany({
      where: siteId ? { siteId } : {},
      select: { zoneId: true },
    });
    const ruleCount = new Map<string, number>();
    for (const r of rules) {
      if (r.zoneId) ruleCount.set(r.zoneId, (ruleCount.get(r.zoneId) ?? 0) + 1);
    }
    const zoneStats: ZoneStat[] = zones.map((z) => ({
      zoneId: z.id,
      name: z.name,
      cameraId: z.cameraId,
      rules: ruleCount.get(z.id) ?? 0,
      threatMultiplier: z.threatMultiplier,
    }));
    const total = rows.reduce((acc, r) => acc + r.threatScore, 0);
    return {
      trend: trendByDay(rows),
      byCamera,
      zones: zoneStats,
      totals: { events: rows.length, avgThreat: rows.length > 0 ? Math.round((total / rows.length) * 10) / 10 : 0 },
    };
  }
}

@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('summary') summary(@SiteId() siteId: string) {
    return this.analytics.summary(siteId);
  }
}

@Module({ imports: [DbModule], controllers: [AnalyticsController], providers: [AnalyticsService], exports: [AnalyticsService] })
export class AnalyticsModule {}
