import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { readSecret } from './secrets';

/** AES-256-GCM envelope for channel configs at rest (07-security.md §3). */
export interface SealedConfig {
  enc: 'v1';
  iv: string;
  data: string;
}

function key(): Buffer | null {
  const raw = readSecret('CHANNEL_CONFIG_KEY', '');
  if (!raw) return null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  if (raw.length === 32) return Buffer.from(raw, 'utf8');
  throw new Error('CHANNEL_CONFIG_KEY must be 32 bytes (raw) or 64 hex chars');
}

export function encryptConfig(config: Record<string, unknown>): Record<string, unknown> | SealedConfig {
  const k = key();
  if (!k) return config;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', k, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(config), 'utf8'), cipher.final()]);
  return { enc: 'v1', iv: iv.toString('base64'), data: Buffer.concat([data, cipher.getAuthTag()]).toString('base64') };
}

export function decryptConfig(stored: Record<string, unknown>): Record<string, unknown> {
  if ((stored as unknown as SealedConfig).enc !== 'v1') return stored;
  const sealed = stored as unknown as SealedConfig;
  const k = key();
  if (!k) throw new Error('channel config is sealed but CHANNEL_CONFIG_KEY is missing');
  const raw = Buffer.from(sealed.data, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', k, Buffer.from(sealed.iv, 'base64'));
  decipher.setAuthTag(raw.subarray(raw.length - 16));
  const plain = Buffer.concat([decipher.update(raw.subarray(0, raw.length - 16)), decipher.final()]);
  return JSON.parse(plain.toString('utf8')) as Record<string, unknown>;
}
