import { Injectable } from '@nestjs/common';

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

// M0 in-memory store; durable Postgres persist-before-enqueue lands with TypeORM (FR-EIS-03).
@Injectable()
export class EventsService {
  private readonly events = new Map<string, SentinelEvent>();
  private readonly bookmarks = new Map<string, { eventId: string; note?: string }>();

  ingest(e: SentinelEvent): SentinelEvent {
    this.events.set(e.eventId, e);
    return e;
  }

  list(filters: { camera?: string; threatScoreMin?: number; from?: string; to?: string }) {
    return [...this.events.values()].filter(
      (e) =>
        (!filters.camera || e.cameraId === filters.camera) &&
        (!filters.threatScoreMin || e.threatScore >= filters.threatScoreMin) &&
        (!filters.from || e.startTime >= filters.from) &&
        (!filters.to || e.startTime <= filters.to),
    );
  }

  get(id: string) { return this.events.get(id) ?? null; }

  bookmark(id: string, note?: string) {
    // Creates a recording_bookmarks row (05-data-model.md §3.9); bookmarks survive retention pruning.
    this.bookmarks.set(id, { eventId: id, note });
    return { eventId: id, bookmarked: true, note };
  }
}
