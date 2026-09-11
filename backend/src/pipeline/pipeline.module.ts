import { Inject, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { EventsModule } from '../events/events.module';
import { EventsService } from '../events/events.service';
import { RealtimeModule, RealtimeGateway } from '../realtime/realtime.module';
import { readSecret } from '../common/secrets';

export const PIPELINE_QUEUE = 'PIPELINE_QUEUE';

export interface ScoreJob {
  eventId: string;
  objectType: string;
  hour: number;
}

function redisConnection(): Redis | null {
  if (process.env.SKIP_REDIS === '1') return null;
  const url = readSecret('REDIS_URL', '');
  if (!url) return null;
  return new Redis(url, { maxRetriesPerRequest: null });
}

/**
 * M0 event pipeline (chain of BullMQ jobs per 03-architecture.md §4):
 * persist (done by IngestService BEFORE enqueue, FR-EIS-03) → score via
 * ai-service → store breakdown → WS emit. Rule evaluation lands M1.
 */
@Injectable()
export class PipelineWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(PipelineWorkerService.name);
  private worker?: Worker;

  constructor(
    private readonly events: EventsService,
    private readonly gateway: RealtimeGateway,
  ) {}

  onModuleInit() {
    if (process.env.SKIP_REDIS === '1') {
      this.log.warn('SKIP_REDIS=1 — pipeline worker disabled (events persist, no scoring)');
      return;
    }
    const connection = redisConnection();
    if (!connection) {
      this.log.warn('no REDIS_URL — pipeline worker disabled (events persist, no scoring)');
      return;
    }
    this.worker = new Worker(
      'event-pipeline',
      async (job) => this.score(job.data as ScoreJob),
      { connection, concurrency: 5 },
    );
    this.worker.on('failed', (job, err) => this.log.error(`score job ${job?.id} failed: ${err.message}`));
    this.log.log('pipeline worker started (event-pipeline)');
  }

  async onModuleDestroy() {
    await this.worker?.close();
  }

  async score(data: ScoreJob): Promise<void> {
    const evt = await this.events.get(data.eventId);
    if (!evt) {
      this.log.warn(`score: event ${data.eventId} not found`);
      return;
    }
    const base = process.env.AI_SERVICE_URL ?? 'http://ai-service:8000';
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 5000);
      try {
        const res = await fetch(`${base}/threat/score`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            object_type: data.objectType,
            hour: data.hour,
            zone_multiplier: 1.0,
            behavior: 'normal',
            identity_tier: 'unknown',
          }),
          signal: ctl.signal,
        });
        if (!res.ok) throw new Error(`ai-service ${res.status}`);
        const body = (await res.json()) as { threatScore: number; breakdown: Record<string, number> };
        await this.events.updateThreat(data.eventId, body.threatScore, body.breakdown);
        const updated = (await this.events.get(data.eventId)) ?? evt;
        this.gateway.emitEventNew({
          eventId: updated.eventId,
          cameraId: updated.cameraId,
          objectType: updated.objectType,
          threatScore: updated.threatScore,
          startTime: updated.startTime,
          hasSnapshot: updated.hasSnapshot,
        });
        if (updated.threatScore > 70) {
          this.gateway.emitThreatAlert({
            eventId: updated.eventId,
            severity: updated.threatScore >= 85 ? 'CRITICAL' : 'HIGH',
            threatScore: updated.threatScore,
            reasons: [`threat score ${updated.threatScore} above alert threshold`],
          });
        }
      } finally {
        clearTimeout(t);
      }
    } catch (err) {
      // Scoring must never lose the persisted event — it stays at score 0 for review.
      this.log.error(`score failed for ${data.eventId}: ${(err as Error).message}`);
    }
  }
}

@Module({
  imports: [EventsModule, RealtimeModule],
  providers: [
    {
      provide: PIPELINE_QUEUE,
      useFactory: (): Queue<ScoreJob> | null => {
        const connection = redisConnection();
        if (!connection) return null;
        return new Queue<ScoreJob>('event-pipeline', { connection });
      },
    },
    PipelineWorkerService,
  ],
  exports: [PIPELINE_QUEUE],
})
export class PipelineModule {}
