import { Inject, Injectable, Optional } from '@nestjs/common';
import type { BehaviorLog as BehaviorRow, PersistedEvent as EventRow } from '@prisma/client';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';
import { publishSite } from '../common/mqtt-pub';
import { correlationId } from '../common/correlation';
import { isUuid } from '../common/uuid';
import { siteForbidden } from '../tenant/tenant.module';

export interface SentinelEvent {
  eventId: string;
  cameraId: string;
  objectType: string;
  threatScore: number;
  threatScoreBreakdown?: Record<string, number>;
  startTime: string;
  endTime?: string;
  hasSnapshot: boolean;
  hasClip?: boolean;
}

const toEvent = (e: EventRow): SentinelEvent => ({  eventId: e.id,
  cameraId: e.cameraId,
  objectType: e.objectType,
  threatScore: e.threatScore,
  threatScoreBreakdown: (e.threatScoreBreakdown as Record<string, number> | null) ?? undefined,
  startTime: e.startTime.toISOString(),
  endTime: e.endTime?.toISOString(),
  hasSnapshot: e.hasSnapshot,
  hasClip: e.hasClip,
});

export interface BehaviorEntry {
  behaviorType: string;
  dwellSeconds: number | null;
  crossingCount: number | null;
  at: string;
}

const toBehavior = (b: BehaviorRow): BehaviorEntry => ({
  behaviorType: b.behaviorType,
  dwellSeconds: b.dwellSeconds,
  crossingCount: b.crossingCount,
  at: b.createdAt.toISOString(),
});

export interface EventFilters {
  camera?: string;
  zone?: string;
  faceProfileId?: string;
  threatScoreMin?: number;
  from?: string;
  to?: string;
  siteId?: string;
}

/** Mirrors ai-service IDENTITY_FACTORS (scoring.py): rescoring is exact, no inference call needed. */
export const IDENTITY_FACTORS: Record<string, number> = { family: 0.1, friend: 0.4, service: 0.4, visitor: 0.4, unknown: 1.0 };

export function rescoreBreakdown(breakdown: Record<string, number>, tier: string): { score: number; breakdown: Record<string, number> } {  const oldF = breakdown['F_identity'] ?? 1.0;
  const newF = IDENTITY_FACTORS[tier] ?? 1.0;
  const raw = ((breakdown['raw'] ?? 0) / (oldF || 1)) * newF;
  return { score: Math.min(100, Math.max(0, Math.round(raw))), breakdown: { ...breakdown, F_identity: newF, raw } };
}

@Injectable()
export class EventsService {
  private readonly memory = new Map<string, SentinelEvent>();
  private readonly memoryBookmarks = new Map<string, { eventId: string; note?: string }>();
  private readonly memoryBehavior = new Map<string, BehaviorEntry[]>();

  constructor(@Optional() @Inject(PRISMA) private readonly prisma: Prisma) {}

  /** FR-EIS-03: durable persist. Callers enqueue downstream jobs only AFTER this resolves. */
  async ingest(e: SentinelEvent): Promise<SentinelEvent> {
    if (!this.prisma) {
      this.memory.set(e.eventId, e);
      return e;
    }
    const row = await this.prisma.persistedEvent.create({
      data: {
        // Reuse the Frigate id as the row id only when it is a valid UUID;
        // anything else falls back to gen_random_uuid() with frigateEventId kept.
        ...(isUuid(e.eventId) ? { id: e.eventId } : {}),
        frigateEventId: e.eventId,
        cameraId: e.cameraId,
        objectType: e.objectType,
        threatScore: e.threatScore,
        threatScoreBreakdown: e.threatScoreBreakdown ?? undefined,
        hasSnapshot: e.hasSnapshot,
        hasClip: e.hasClip ?? false,
        startTime: new Date(e.startTime),
        endTime: e.endTime ? new Date(e.endTime) : null,
      },
    });
    return toEvent(row);
  }

  async list(filters: EventFilters): Promise<SentinelEvent[]> {
    if (!this.prisma) {
      return [...this.memory.values()].filter(
        (e) =>
          (!filters.camera || e.cameraId === filters.camera) &&
          (!filters.threatScoreMin || e.threatScore >= filters.threatScoreMin) &&
          (!filters.from || e.startTime >= filters.from) &&
          (!filters.to || e.startTime <= filters.to),
      );
    }
    let cameraIds: string[] | undefined;
    if (filters.siteId) {
      const cams = await this.prisma.camera.findMany({ where: { siteId: filters.siteId }, select: { id: true } });
      cameraIds = cams.map((c) => c.id);
      if (filters.camera && !cameraIds.includes(filters.camera)) return [];
    }
    if (filters.zone) {
      if (!isUuid(filters.zone)) return [];
      const zone = await this.prisma.zone.findUnique({ where: { id: filters.zone } });
      if (!zone) return [];
      if (filters.siteId) await this.checkSite({ cameraId: zone.cameraId } as SentinelEvent, filters.siteId);
      const inSite = !cameraIds || cameraIds.includes(zone.cameraId);
      if (!inSite) return [];
      if (filters.camera && filters.camera !== zone.cameraId) return [];
      cameraIds = [zone.cameraId];
    }
    let eventIds: string[] | undefined;
    if (filters.faceProfileId) {
      const recs = await this.prisma.faceRecognition.findMany({
        where: { profileId: filters.faceProfileId },
        select: { eventId: true },
        take: 500,
      });
      eventIds = [...new Set(recs.map((r) => r.eventId))];
      if (eventIds.length === 0) return [];
    }
    const rows = await this.prisma.persistedEvent.findMany({
      where: {
        ...(filters.camera ? { cameraId: filters.camera } : {}),
        ...(cameraIds && !filters.camera ? { cameraId: { in: cameraIds } } : {}),
        ...(eventIds ? { OR: [{ id: { in: eventIds } }, { frigateEventId: { in: eventIds } }] } : {}),
        ...(filters.threatScoreMin ? { threatScore: { gte: filters.threatScoreMin } } : {}),
        ...(filters.from || filters.to
          ? { startTime: { ...(filters.from ? { gte: new Date(filters.from) } : {}), ...(filters.to ? { lte: new Date(filters.to) } : {}) } }
          : {}),
      },
      orderBy: { startTime: 'desc' },
      take: 200,
    });
    return rows.map(toEvent);
  }

  private async checkSite(event: SentinelEvent | null, siteId?: string): Promise<SentinelEvent | null> {
    if (!event || !siteId || !this.prisma) return event;
    const cam = await this.prisma.camera.findUnique({ where: { id: event.cameraId } });
    if (cam && cam.siteId && cam.siteId !== siteId) siteForbidden();
    return event;
  }

  async get(id: string, siteId?: string): Promise<SentinelEvent | null> {
    const mem = this.memory.get(id);
    if (mem || !this.prisma) return mem ?? null;
    const row = await this.prisma.persistedEvent.findFirst({
      where: isUuid(id) ? { OR: [{ id }, { frigateEventId: id }] } : { frigateEventId: id },
    });
    return this.checkSite(row ? toEvent(row) : null, siteId);
  }

  /** Frigate re-publishes `update`/`end` for the same detection — only the first sighting creates an event. */
  async findByFrigateId(frigateEventId: string): Promise<SentinelEvent | null> {
    if (!this.prisma) {
      for (const e of this.memory.values()) {
        if (e.eventId === frigateEventId) return e;
      }
      return null;
    }
    const row = await this.prisma.persistedEvent.findFirst({ where: { frigateEventId } });
    return row ? toEvent(row) : null;
  }

  /** Pipeline worker: store the computed score + breakdown for auditability. */
  async updateThreat(eventId: string, score: number, breakdown: Record<string, number>): Promise<void> {
    const mem = this.memory.get(eventId);
    if (mem) {
      mem.threatScore = score;
      mem.threatScoreBreakdown = breakdown;
    }
    if (this.prisma) {
      const row = await this.prisma.persistedEvent.findFirst({
        where: isUuid(eventId) ? { OR: [{ id: eventId }, { frigateEventId: eventId }] } : { frigateEventId: eventId },
      });
      if (row) {
        await this.prisma.persistedEvent.update({
          where: { id_startTime: { id: row.id, startTime: row.startTime } },
          data: { threatScore: Math.round(score), threatScoreBreakdown: breakdown },
        });
      }
    }
  }

  /** Re-score an event after face assignment (FR-FRS-04 → threat update). */
  async applyIdentityTier(eventId: string, tier: string): Promise<SentinelEvent | null> {
    const evt = await this.get(eventId);
    if (!evt?.threatScoreBreakdown) return evt;
    const { score, breakdown } = rescoreBreakdown(evt.threatScoreBreakdown, tier);
    await this.updateThreat(eventId, score, breakdown);
    return this.get(eventId);
  }

  async bookmark(id: string, note?: string, siteId?: string): Promise<{ eventId: string; bookmarked: boolean; note?: string }> {
    // Bookmarks survive retention pruning; actual video stays under Frigate retention.
    if (this.prisma) {
      const evt = await this.get(id, siteId);
      await this.prisma.recordingBookmark.create({
        data: {
          cameraId: evt?.cameraId ?? '',
          eventId: id,
          frigateRecordingId: id,
          startTime: evt ? new Date(evt.startTime) : new Date(),
          note: note ?? null,
        },
      });
      let site = siteId ?? null;
      if (!site && evt && this.prisma) {
        const cam = await this.prisma.camera.findUnique({ where: { id: evt.cameraId }, select: { siteId: true } });
        site = cam?.siteId ?? null;
      }
      publishSite(site, ['recordings', 'bookmarked'], { eventId: id, cameraId: evt?.cameraId ?? null, note: note ?? null, requestId: correlationId() ?? id });
    } else {
      this.memoryBookmarks.set(id, { eventId: id, note });
    }
    return { eventId: id, bookmarked: true, note };
  }

  /** Persist one behavior analysis outcome per scoring pass (FR-TAS-01..03). */
  async recordBehavior(eventId: string, entry: { behaviorType: string; dwellSeconds: number; crossingCount: number }): Promise<void> {
    if (this.prisma) {
      await this.prisma.behaviorLog.create({ data: { eventId, ...entry } });
      return;
    }
    const list = this.memoryBehavior.get(eventId) ?? [];
    list.push({ ...entry, dwellSeconds: entry.dwellSeconds, crossingCount: entry.crossingCount, at: new Date().toISOString() });
    this.memoryBehavior.set(eventId, list);
  }

  async getBehavior(eventId: string): Promise<BehaviorEntry[]> {
    if (!this.prisma) return this.memoryBehavior.get(eventId) ?? [];
    const rows = await this.prisma.behaviorLog.findMany({ where: { eventId }, orderBy: { createdAt: 'desc' }, take: 20 });
    return rows.map(toBehavior);
  }
}
