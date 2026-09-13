import { Logger } from '@nestjs/common';
import mqtt from 'mqtt';
import { readSecret } from './secrets';

let client: mqtt.MqttClient | null = null;
const log = new Logger('MqttPub');

/**
 * Best-effort publish of Sentinel-originated durable events for local
 * subscribers (IR-01, e.g. future Home Assistant). Never throws — MQTT is the
 * event bus, but a publish failure must not break the request/job path.
 */
export function publishSentinel(topic: string, payload: unknown): void {
  if (process.env.SKIP_MQTT === '1') return;
  try {
    if (!client) {
      client = mqtt.connect(readSecret('MQTT_URL', 'mqtt://mosquitto:1883'), { reconnectPeriod: 5000 });
      client.on('error', (err) => log.warn(`mqtt publish socket: ${err.message}`));
    }
    void client.publishAsync(topic, JSON.stringify(payload)).catch((err: Error) => log.warn(`publish ${topic}: ${err.message}`));
  } catch (err) {
    log.warn(`publish ${topic}: ${(err as Error).message}`);
  }
}

/** Namespace for rows predating multitenancy (backfilled to the default site). */
export const DEFAULT_NAMESPACE = 'default';

/** Per-site topic namespace: sentinel/<site>/<rest> (06-api-spec §3). */
export function siteTopic(siteId: string | null | undefined, ...rest: string[]): string {
  return ['sentinel', siteId ?? DEFAULT_NAMESPACE, ...rest].join('/');
}

/** Publish a site-stamped frame on its namespaced topic; payload always carries siteId. */
export function publishSite(siteId: string | null | undefined, rest: string[], payload: Record<string, unknown>): void {
  publishSentinel(siteTopic(siteId, ...rest), { ...payload, siteId: siteId ?? DEFAULT_NAMESPACE });
}
