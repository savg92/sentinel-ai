import { Inject, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { EventsModule } from '../events/events.module';
import { EventsService } from '../events/events.service';
import { RealtimeModule, RealtimeGateway } from '../realtime/realtime.module';
import { ZonesModule } from '../zones/zones.module';
import { ZonesService } from '../zones/zones.module';
import { RulesModule } from '../rules/rules.module';
import { RulesService } from '../rules/rules.module';
import { ruleMatches } from '../rules/rule-eval';
import { NotificationsModule, NOTIFY_QUEUE, NotifyJob } from '../notifications/notifications.module';
import { NotificationsService } from '../notifications/notifications.module';
import { TenantModule, TenantService } from '../tenant/tenant.module';
import { readSecret } from '../common/secrets';
import { publishSite } from '../common/mqtt-pub';

export const PIPELINE_QUEUE = 'PIPELINE_QUEUE';

export interface ScoreJob {
  eventId: string;
  objectType: string;
  hour: number;
  cameraId: string;
  /** Frigate zone names from the detection payload (mapped to our zones by name). */
  frigateZones: string[];
  /** Normalized bbox [x, y, w, h] for behavior tracking (FR-TAS-01). */
  box?: [number, number, number, number];
  /** Correlation id carried across queue, AI calls, MQTT, and WS frames. */
  requestId?: string;
}

function redisConnection(): Redis | null {
  if (process.env.SKIP_REDIS === '1') return null;
  const url = readSecret('REDIS_URL', '');
  if (!url) return null;
  return new Redis(url, { maxRetriesPerRequest: null });
}

/**
 * M1 event pipeline (chain of BullMQ jobs per 03-architecture.md §4):
 * persist (IngestService, BEFORE enqueue, FR-EIS-03) → behavior stub → score
 * via ai-service with the zone multiplier → rule evaluation (FR-RES-03) →
 * notify enqueue → WS emit. Each stage degrades independently.
 */
@Injectable()
export class PipelineWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(PipelineWorkerService.name);
  private worker?: Worker;

  constructor(
    private readonly events: EventsService,
    private readonly gateway: RealtimeGateway,
    private readonly zones: ZonesService,
    private readonly rules: RulesService,
    private readonly notifications: NotificationsService,
    private readonly tenants: TenantService,
    @Optional() @Inject(NOTIFY_QUEUE) private readonly notifyQueue: Queue<NotifyJob> | null,
  ) {}

  private async siteOf(cameraId: string): Promise<string | null> {
    try {
      return await this.tenants.siteForCamera(cameraId);
    } catch {
      return null;
    }
  }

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
    // A poison job must fail loudly once, never retry-loop or crash the worker.
    try {
      const siteId = await this.tenants.siteForCamera(data.cameraId).catch(() => null);
      await this.tenants.transact(siteId, () => this.scoreInner(data));
    } catch (err) {
      this.log.error(`score aborted for ${data.eventId}: ${(err as Error).message}`);
    }
  }

  private async scoreInner(data: ScoreJob): Promise<void> {
    const evt = await this.events.get(data.eventId);
    if (!evt) {
      this.log.warn(`score: event ${data.eventId} not found`);
      return;
    }
    const requestId = data.requestId ?? data.eventId;
    // Resolve Frigate zone names to our zones (matched by name — operators
    // name Sentinel zones after their Frigate zones) for the M_zone multiplier.
    const cameraZones = await this.zones.forCamera(data.cameraId).catch(() => []);
    const matchedZoneIds = cameraZones.filter((z) => data.frigateZones.includes(z.name)).map((z) => z.id);
    const zoneMultiplier = matchedZoneIds.length
      ? Math.max(...cameraZones.filter((z) => matchedZoneIds.includes(z.id)).map((z) => z.threatMultiplier))
      : 1.0;

    const base = process.env.AI_SERVICE_URL ?? 'http://ai-service:8000';
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 10000);
      try {
        const post = async (path: string, payload: unknown) => {
          const token = readSecret('AI_SERVICE_TOKEN', '');
          const res = await fetch(`${base}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(token ? { 'X-AI-Token': token } : {}) },
            body: JSON.stringify(payload),
            signal: ctl.signal,
          });
          if (!res.ok) throw new Error(`ai-service ${path} → ${res.status}`);
          return (await res.json()) as Record<string, number | string>;
        };
        // Behavior first (FR-TAS-01..03): track history → behavior multiplier.
        const zone = data.frigateZones[0] ?? '';
        const behav = await post('/behavior/analyze', {
          event_id: data.eventId,
          object_type: data.objectType,
          ...(data.box ? { box: data.box } : {}),
          zone,
          timestamp: Date.now() / 1000,
        }).catch(() => ({ behavior: 'normal', behavior_multiplier: 1.0, dwell_seconds: 0, crossing_count: 0 }));
        const behavior = String(behav.behavior ?? 'normal');
        const dwellSeconds = Number(behav.dwell_seconds ?? 0);
        const crossingCount = Number(behav.crossing_count ?? 0);
        await this.events.recordBehavior(data.eventId, { behaviorType: behavior, dwellSeconds, crossingCount }).catch((err: Error) => this.log.error(`behavior persist: ${err.message}`));

        const scored = await post('/threat/score', {
          object_type: data.objectType,
          hour: data.hour,
          zone_multiplier: zoneMultiplier,
          behavior,
          identity_tier: 'unknown',
        });
        const threatScore = Number(scored.threatScore ?? 0);
        const breakdown = (scored.breakdown ?? {}) as unknown as Record<string, number>;
        await this.events.updateThreat(data.eventId, threatScore, breakdown);
        const updated = (await this.events.get(data.eventId)) ?? evt;
        publishSite(await this.siteOf(updated.cameraId), ['events', 'processed'], {
          eventId: updated.eventId,
          cameraId: updated.cameraId,
          requestId,
          objectType: updated.objectType,
          threatScore: updated.threatScore,
          startTime: updated.startTime,
          hasSnapshot: updated.hasSnapshot,
        });

        // FR-RES-03: evaluate enabled rules against the scored event.
        const rules = await this.rules.enabledRules().catch(() => []);
        const matched = rules.filter((r) =>
          ruleMatches(r, { objectType: updated.objectType, cameraId: updated.cameraId, zoneIds: matchedZoneIds, hour: data.hour }, updated.threatScore),
        );
        for (const rule of matched) {
          await this.rules.recordMatch(updated.eventId, rule.id).catch((err: Error) => this.log.error(`rule match persist: ${err.message}`));
          publishSite(await this.siteOf(updated.cameraId), ['events', 'rule_matched'], { eventId: updated.eventId, ruleId: rule.id, threatScore: updated.threatScore, requestId });
        }
        const reasons = [
          ...matched.map((r) => `Rule matched: ${r.name}`),
          ...(behavior !== 'normal' ? [`Behavior: ${behavior} (dwell ${dwellSeconds}s, ${crossingCount} crossings)`] : []),
          ...(updated.threatScore > 70 ? [`threat score ${updated.threatScore} above alert threshold`] : []),
        ];

        this.gateway.emitEventNew({
          eventId: updated.eventId,
          cameraId: updated.cameraId,
          requestId,
          objectType: updated.objectType,
          threatScore: updated.threatScore,
          startTime: updated.startTime,
          hasSnapshot: updated.hasSnapshot,
        });
        if (matched.length > 0 || updated.threatScore > 70) {
          this.gateway.emitThreatAlert({
            eventId: updated.eventId,
            requestId,
            severity: updated.threatScore >= 85 ? 'CRITICAL' : 'HIGH',
            threatScore: updated.threatScore,
            reasons,
          });
        }
        // Hand off to the notifications queue (or inline when redis is down) —
        // per-channel thresholds + rate limits apply there (FR-NFS-01/03).
        const notifyJob: NotifyJob = {
          eventId: updated.eventId,
          cameraId: updated.cameraId,
          objectType: updated.objectType,
          score: updated.threatScore,
          reasons,
          requestId,
        };
        if (this.notifyQueue) {
          await this.notifyQueue.add('notify', notifyJob).catch((err: Error) => this.log.error(`notify enqueue: ${err.message}`));
        } else {
          // No redis: run delivery inline so alerts still fire (best-effort, never fatal).
          await this.notifications.notify(notifyJob).catch((err: Error) => this.log.error(`inline notify: ${err.message}`));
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
  imports: [EventsModule, RealtimeModule, ZonesModule, RulesModule, NotificationsModule, TenantModule],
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
