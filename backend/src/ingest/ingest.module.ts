import { Injectable, Logger, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import mqtt from 'mqtt';
import { EventsService } from '../events/events.service';
import { readSecret } from '../common/secrets';

// Durable vs ephemeral per 02-srs.md FR-EIS-02.
const DURABLE = new Set(['person', 'car', 'rule_matched', 'notification_sent', 'face_recognized', 'recording_bookmarked']);

@Injectable()
export class IngestService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(IngestService.name);
  private client?: mqtt.MqttClient;
  private backoffMs = 1000;

  constructor(private readonly events: EventsService) {}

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
      this.client?.subscribe(['frigate/events', 'frigate/stats']);
    });
    this.client.on('message', (topic, buf) => this.handle(topic, buf.toString()));
    // FR-EIS-04: exponential backoff reconnect, no durable-event loss (buffered in PG in full impl).
    this.client.on('close', () => {
      this.log.warn(`mqtt closed; reconnecting in ${this.backoffMs}ms`);
      setTimeout(() => this.connect(), this.backoffMs);
      this.backoffMs = Math.min(this.backoffMs * 2, 30_000);
    });
  }

  handle(topic: string, raw: string) {
    if (topic === 'frigate/stats') return { ephemeral: true }; // → Health service, never persisted.
    try {
      const msg = JSON.parse(raw) as { id?: string; camera?: string; label?: string; type?: string };
      const kind = msg.type ?? msg.label ?? 'unknown';
      if (!DURABLE.has(kind) && kind !== 'person') return { ephemeral: true, kind };
      // FR-EIS-03: persist BEFORE downstream BullMQ enqueue (TypeORM in full impl; in-memory here).
      const persisted = this.events.ingest({
        eventId: msg.id ?? `evt_${Date.now()}`,
        cameraId: msg.camera ?? 'unknown',
        objectType: msg.label ?? 'person',
        threatScore: 0,
        startTime: new Date().toISOString(),
        hasSnapshot: false,
      });
      return { durable: true, event: persisted };
    } catch (err) {
      this.log.error(`bad frigate payload: ${(err as Error).message}`);
      return { error: true };
    }
  }
}

@Module({ providers: [IngestService], exports: [IngestService] })
export class IngestModule {}
