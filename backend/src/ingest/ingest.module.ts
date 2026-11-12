import { Inject, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { Queue } from 'bullmq';
import mqtt from 'mqtt';
import { CamerasService } from '../cameras/cameras.service';
import { CamerasModule } from '../cameras/cameras.module';
import { EventsModule } from '../events/events.module';
import { EventsService } from '../events/events.service';
import { FacesModule } from '../faces/faces.module';
import { FacesService } from '../faces/faces.module';
import { DEFAULT_SITE_ID, TenantModule, TenantService } from '../tenant/tenant.module';
import { PIPELINE_QUEUE, PipelineModule, ScoreJob } from '../pipeline/pipeline.module';
import { readSecret } from '../common/secrets';
import { presenceSnapshot, touchPresence } from '../common/presence';

// Durable vs ephemeral per 02-srs.md FR-EIS-02.
const DURABLE = new Set(['person', 'car', 'dog', 'cat', 'doorbell', 'rule_matched', 'notification_sent', 'face_recognized', 'recording_bookmarked']);

/** LightNVR label vocabulary → Sentinel's durable classes. Unknown labels
 * (motion, animal, bicycle, …) stay ephemeral rather than creating noise. */
const LIGHTNVR_LABELS: Record<string, string> = {
  person: 'person',
  human: 'person',
  people: 'person',
  pedestrian: 'person',
  face: 'person',
  car: 'car',
  vehicle: 'car',
  truck: 'car',
  bus: 'car',
  motorcycle: 'car',
  dog: 'dog',
  cat: 'cat',
};

interface LightNvrDetection {
  label?: string;
  confidence?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  zone_id?: string | string[];
}

@Injectable()
export class IngestService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(IngestService.name);
  private client?: mqtt.MqttClient;
  private backoffMs = 1000;

  constructor(
    private readonly events: EventsService,
    private readonly cameras: CamerasService,
    private readonly faces: FacesService,
    @Optional() @Inject(PIPELINE_QUEUE) private readonly queue: Queue<ScoreJob> | null,
    @Optional() private readonly tenants?: TenantService,
  ) {}

  /** Single-site pin for command handling; unset handles every site (06-api-spec §3). */
  private commandSite(): string | null {
    return process.env.SENTINEL_SITE_ID ?? null;
  }

  onModuleInit() {
    if (process.env.SKIP_MQTT === '1') return; // tests / offline scaffold
    this.connect();
  }

  onModuleDestroy() { this.client?.end(true); }

  private connect() {
    const url = readSecret('MQTT_URL', 'mqtt://mosquitto:1883');
    this.client = mqtt.connect(url, { reconnectPeriod: 0 });
    this.client.on('connect', () => {
      this.log.log('mqtt connected');
      this.backoffMs = 1000;
      this.client?.subscribe([
        'frigate/events',
        'frigate/stats',
        'frigate-remote/+/events',
        'frigate-remote/+/stats',
        'lightnvr/detections/+',
        'sentinel/+/commands/face_reindex',
      ]);
    });
    this.client.on('message', (topic, buf) => {
      // Never let a poison message kill the process: handle() resolves on all
      // known failures, and this catch is the backstop for anything else.
      this.handle(topic, buf.toString()).catch((err: Error) => this.log.error(`unhandled ingest failure: ${err.message}`));
    });
    // FR-EIS-04: exponential backoff reconnect, no durable-event loss (buffered in PG in full impl).
    this.client.on('close', () => {
      this.log.warn(`mqtt closed; reconnecting in ${this.backoffMs}ms`);
      setTimeout(() => this.connect(), this.backoffMs);
      this.backoffMs = Math.min(this.backoffMs * 2, 30_000);
    });
  }

  /** Last Frigate traffic per camera key (local name or <node>/<name>); drives presence. */
  lastSeen(): Record<string, string> {
    return presenceSnapshot();
  }

  private touch(cameraKey: string): void {
    touchPresence(cameraKey);
  }

  async handle(topic: string, raw: string) {
    if (topic === 'frigate/stats') {
      try {
        const stats = JSON.parse(raw) as { cameras?: Record<string, unknown> };
        if (stats.cameras) for (const name of Object.keys(stats.cameras)) this.touch(name);
      } catch {
        /* malformed stats never break ingest */
      }
      return { ephemeral: true }; // → Health service, never persisted.
    }
    if (topic.startsWith('lightnvr/detections/')) return this.handleLightNvr(topic, raw);
    const remoteStats = topic.match(/^frigate-remote\/([^/]+)\/stats$/);
    if (remoteStats) return { ephemeral: true, node: remoteStats[1] };
    const remote = topic.match(/^frigate-remote\/([^/]+)\/events$/);
    const cmdMatch = topic.match(/^sentinel\/([^/]+)\/commands\/face_reindex$/);
    if (cmdMatch) return this.handleReindex(raw, cmdMatch[1]);
    try {
      const msg = JSON.parse(raw) as {
        id?: string; camera?: string; label?: string; type?: string; zones?: string[]; box?: [number, number, number, number];
        after?: { id?: string; camera?: string; label?: string; box?: [number, number, number, number]; current_zones?: string[]; entered_zones?: string[] };
      };
      // Frigate publishes {before, after, type: new|update|end}; accept the flat test shape too.
      const after = msg.after ?? {};
      const label = after.label ?? msg.label ?? '';
      const kind = label || msg.type || 'unknown';
      if (!DURABLE.has(kind) && kind !== 'person') return { ephemeral: true, kind };
      const frigateId = after.id ?? msg.id ?? `evt_${Date.now()}`;
      const frigateCamera = after.camera ?? msg.camera ?? 'unknown';
      // Remote Frigate nodes arrive via bridge on frigate-remote/<node>/events
      // (08-deployment.md §3.3); namespacing the camera key keeps duplicate
      // camera names on different nodes from colliding.
      const node = remote?.[1];
      const cameraKey = node ? `${node}/${frigateCamera}` : frigateCamera;
      const frigateZones = after.current_zones ?? after.entered_zones ?? msg.zones ?? [];
      const box = after.box ?? msg.box;
      const seen = await this.events.findByFrigateId(frigateId);
      if (seen) {
        this.touch(cameraKey);
        return { durable: true, event: seen, duplicate: true };
      }
      // FR-EIS-03: persist BEFORE any downstream enqueue, inside the owning
      // site's transaction so RLS accepts the rows.
      const siteId = await this.siteForKey(cameraKey);
      const run = async () => {
        const cameraId = await this.cameras.findOrCreatePlaceholder(cameraKey, siteId);
        this.touch(cameraKey);
        const persisted = await this.events.ingest({
          eventId: frigateId,
          cameraId,
          objectType: label || 'person',
          threatScore: 0,
          startTime: new Date().toISOString(),
          hasSnapshot: false,
        });
        // Downstream scoring is best-effort: a queue outage must never lose the persisted event.
        if (this.queue) {
          try {
            await this.queue.add('score', {
              eventId: persisted.eventId,
              objectType: persisted.objectType,
              hour: new Date(persisted.startTime).getHours(),
              cameraId: persisted.cameraId,
              frigateZones,
              requestId: persisted.eventId,
              ...(box && box.length === 4 ? { box } : {}),
            });
          } catch (err) {
            this.log.error(`enqueue failed for ${persisted.eventId}: ${(err as Error).message}`);
          }
        }
        return { durable: true, event: persisted };
      };
      // NOTE: `return await` is load-bearing here — a bare `return` of a
      // rejecting promise bypasses the try/catch below and the rejection
      // escapes as unhandled, which kills the process (proven live).
      const result = !this.tenants ? await run() : await this.tenants.transact(siteId, run);
      // Person events get a face crop + match without blocking ingest: the
      // snapshot is fetched after the event is durable, in its own tenant
      // transaction (the ingest one has already committed). Local Frigate only
      // — a remote node's snapshot is not reachable from this backend's URL.
      if (!remote && kind === 'person') {
        const persisted = (result as { event?: { eventId: string } }).event;
        if (persisted?.eventId) this.autoRecognize(siteId, persisted.eventId, frigateId);
      }
      return result;
    } catch (err) {
      this.log.error(`bad frigate payload: ${(err as Error).message}`);
      return { error: true };
    }
  }

  private autoRecognize(siteId: string, eventUuid: string, frigateEventId: string): void {
    const work = () =>
      this.faces.recognizeFromFrigate(eventUuid, frigateEventId).catch((err: Error) => {
        this.log.debug(`auto-recognition skipped for ${frigateEventId}: ${err.message}`);
      });
    if (this.tenants) void this.tenants.transact(siteId, work).catch((err: Error) => this.log.debug(`auto-recognition tx failed: ${err.message}`));
    else void work();
  }

  /** Auto-recognition for LightNVR: the event payload carries a snapshot URL
   * instead of a Frigate event id. */
  private autoRecognizeNvr(siteId: string, eventUuid: string, snapshotUrl?: string): void {
    const load = snapshotUrl ? () => this.cameras.nvrMedia(snapshotUrl) : undefined;
    const work = () =>
      this.faces.recognizeFromNvr(eventUuid, eventUuid, load).catch((err: Error) => {
        this.log.debug(`auto-recognition skipped for ${eventUuid}: ${err.message}`);
      });
    if (this.tenants) void this.tenants.transact(siteId, work).catch((err: Error) => this.log.debug(`auto-recognition tx failed: ${err.message}`));
    else void work();
  }

  /**
   * LightNVR legacy detection payload (lightnvr/detections/<stream>):
   * {stream, timestamp, snapshot_url, detections:[{label,x,y,width,height,zone_id}]}.
   * One MQTT message can carry several objects, so each durable label gets its
   * own Sentinel event with a deterministic id (QoS 1 may redeliver).
   */
  private async handleLightNvr(topic: string, raw: string) {
    const match = topic.match(/^lightnvr\/detections\/([^/]+)$/);
    if (!match) return { ephemeral: true }; // .../<stream>/snapshot is raw JPEG, not JSON
    try {
      const msg = JSON.parse(raw) as {
        stream?: string;
        timestamp?: number;
        snapshot_url?: string;
        detections?: LightNvrDetection[];
      };
      const cameraKey = msg.stream || decodeURIComponent(match[1]);
      if (!cameraKey) return { ephemeral: true };
      this.touch(cameraKey);
      const rawTs = Number(msg.timestamp);
      const at = Number.isFinite(rawTs) && rawTs > 0
        ? new Date(rawTs > 1e12 ? rawTs : rawTs * 1000)
        : new Date();
      const detections = Array.isArray(msg.detections) ? msg.detections : [];
      const durable = detections
        .map((d, index) => {
          const rawLabel = (d.label ?? '').trim().toLowerCase();
          const label = LIGHTNVR_LABELS[rawLabel] ?? (DURABLE.has(rawLabel) ? rawLabel : '');
          const box: [number, number, number, number] | undefined =
            [d.x, d.y, d.width, d.height].every((n) => typeof n === 'number')
              ? [d.x as number, d.y as number, d.width as number, d.height as number]
              : undefined;
          const zones = Array.isArray(d.zone_id) ? d.zone_id : d.zone_id ? [d.zone_id] : [];
          return { index, label, box, zones };
        })
        .filter((d): d is { index: number; label: string; box: [number, number, number, number] | undefined; zones: string[] } => !!d.label);
      if (durable.length === 0) return { ephemeral: true, kind: 'lightnvr' };

      const siteId = await this.siteForKey(cameraKey);
      const run = async () => {
        const cameraId = await this.cameras.findOrCreatePlaceholder(cameraKey, siteId);
        const events: Array<{ eventId: string; label: string }> = [];
        for (const det of durable) {
          const eventId = `lightnvr:${cameraKey}:${Math.floor(at.getTime() / 1000)}:${det.index}:${det.label}`;
          const seen = await this.events.findByFrigateId(eventId);
          if (seen) {
            events.push({ eventId, label: det.label });
            continue;
          }
          const persisted = await this.events.ingest({
            eventId,
            cameraId,
            objectType: det.label,
            threatScore: 0,
            startTime: at.toISOString(),
            hasSnapshot: !!msg.snapshot_url,
          });
          if (this.queue) {
            try {
              await this.queue.add('score', {
                eventId: persisted.eventId,
                objectType: persisted.objectType,
                hour: at.getHours(),
                cameraId: persisted.cameraId,
                frigateZones: det.zones,
                requestId: persisted.eventId,
                ...(det.box ? { box: det.box } : {}),
              });
            } catch (err) {
              this.log.error(`enqueue failed for ${persisted.eventId}: ${(err as Error).message}`);
            }
          }
          events.push({ eventId: persisted.eventId, label: det.label });
        }
        return events;
      };
      const result = !this.tenants ? await run() : await this.tenants.transact(siteId, run);
      const person = result.find((e) => e.label === 'person');
      if (person && msg.snapshot_url) this.autoRecognizeNvr(siteId, person.eventId, msg.snapshot_url);
      return { durable: true, provider: 'lightnvr', events: result };
    } catch (err) {
      this.log.error(`bad lightnvr payload: ${(err as Error).message}`);
      return { error: true };
    }
  }
  /** Owning site for a camera key; first-seen cameras land on the default site. */
  private async siteForKey(cameraKey: string): Promise<string> {
    try {
      const site = await this.tenants?.siteForFrigate(cameraKey);
      if (site) return site;
    } catch {
      /* fall through to default */
    }
    return DEFAULT_SITE_ID;
  }

  private async handleReindex(raw: string, topicSite: string) {
    try {
      const cmd = JSON.parse(raw) as { site_id?: string };
      if (!cmd.site_id) return { error: true, reason: 'missing site_id' };
      if (cmd.site_id !== topicSite) return { error: true, reason: 'topic/payload site mismatch' };
      const pinned = this.commandSite();
      if (pinned && pinned !== cmd.site_id) return { skipped: true, reason: 'site pin mismatch' };
      return await this.faces.reindexSite(cmd.site_id);
    } catch (err) {
      this.log.error(`reindex command failed: ${(err as Error).message}`);
      return { error: true };
    }
  }
}

@Module({ imports: [EventsModule, CamerasModule, PipelineModule, FacesModule, TenantModule], providers: [IngestService], exports: [IngestService] })
export class IngestModule {}
