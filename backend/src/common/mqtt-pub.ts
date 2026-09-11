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
