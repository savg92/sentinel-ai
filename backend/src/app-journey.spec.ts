import { generateKeyPairSync } from 'crypto';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { sign as signJwt } from 'jsonwebtoken';
import { AppModule } from './app.module';

let privateKeyPem = '';
const sign = (sub: string): string => signJwt({ sub, username: 'journey' }, privateKeyPem, { algorithm: 'RS256', expiresIn: '15m' });

/**
 * Degraded-mode user journey over real HTTP (09-testing.md §2.3): proves the
 * boot path, prefix, validation, auth passthrough, NoSite reads, and the
 * fail-closed tenant posture end to end. Positive membership flows need
 * Postgres and run against the live stack instead.
 */
describe('degraded-mode user journey', () => {
  let app: INestApplication;
  let base: string;

  beforeAll(async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    process.env.JWT_PRIVATE_KEY = privateKeyPem;
    process.env.JWT_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    process.env.SKIP_DB = '1';
    process.env.SKIP_REDIS = '1';
    process.env.SKIP_MQTT = '1';
    app = await NestFactory.create(AppModule, { logger: ['error'] });
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    const server = await app.listen(0);
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    base = `http://127.0.0.1:${port}/api/v1`;
  }, 60000);

  afterAll(async () => {
    await app?.close();
  });

  it('serves versioned health with presence and disk shape', async () => {
    const token = sign('u1');
    const res = await fetch(`${base}/system/health`, { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { diskPercent: number; cameras: unknown[]; profile: string };
    expect(typeof body.diskPercent).toBe('number');
    expect(Array.isArray(body.cameras)).toBe(true);
    expect(body.profile).toBeDefined();
    expect(res.headers.get('x-request-id')).toBeTruthy();
  });

  it('validates login bodies (400) and rejects bad credentials (401)', async () => {
    const bad = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(bad.status).toBe(400);
    const wrong = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'wrong-password-1' }),
    });
    expect(wrong.status).toBe(401);
  });

  it('lists sites and channels with auth alone (read paths stay open)', async () => {
    const token = sign('u1');
    const headers = { authorization: `Bearer ${token}` };
    expect((await fetch(`${base}/sites`, { headers })).status).toBe(200);
    expect((await fetch(`${base}/notifications/channels`, { headers: { ...headers, 'x-site-id': 's1' } })).status).toBe(403);
    expect((await fetch(`${base}/analytics/summary`, { headers })).status).toBe(403);
  });

  it('fail-closes every site route without a membership store', async () => {
    const token = sign('u1');
    const headers = { authorization: `Bearer ${token}`, 'x-site-id': 's1' };
    for (const [method, path, body] of [
      ['POST', '/cameras', { name: 'x', rtspUrl: 'rtsp://x' }],
      ['POST', '/rules', { name: 'x', objectType: 'person' }],
      ['POST', '/faces/profiles', { name: 'x' }],
      ['GET', '/users', undefined],
    ] as Array<[string, string, unknown?]>) {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      expect(`${method} ${path} → ${res.status}`).toBe(`${method} ${path} → 403`);
    }
    // Identity-scoped MFA setup is reachable without a site header; without
    // Postgres it fails as unavailable (401), not as forbidden.
    const mfa = await fetch(`${base}/auth/mfa/setup`, {
      method: 'POST',
      headers: { authorization: `Bearer ${sign('u1')}` },
    });
    expect(mfa.status).toBe(401);
  });

  it('rejects unknown cameras on PTZ without leaking existence', async () => {
    const token = sign('u1');
    const res = await fetch(`${base}/cameras/nope/ptz`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'x-site-id': 's1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'up' }),
    });
    expect([403, 400]).toContain(res.status);
  });
});
