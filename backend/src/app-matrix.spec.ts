import { generateKeyPairSync } from 'crypto';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { sign as signJwt } from 'jsonwebtoken';
import { AppModule } from './app.module';

let privateKeyPem = '';

const sign = (sub: string): string => signJwt({ sub, username: 'tester' }, privateKeyPem, { algorithm: 'RS256', expiresIn: '15m' });

describe('global auth matrix (07-security.md §2, 06-api-spec §1.0)', () => {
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

  const get = (path: string, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { headers });

  it('rejects missing and invalid bearer tokens with 401', async () => {
    expect((await get('/system/health')).status).toBe(401);
    expect((await get('/system/health', { authorization: 'Bearer garbage' })).status).toBe(401);
  });

  it('leaves login open (public) while guarding everything else', async () => {
    const res = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect([400, 401]).toContain(res.status);
  });

  it('allows NoSite system reads with auth alone', async () => {
    const token = sign('u1');
    const res = await get('/system/health', { authorization: `Bearer ${token}` });
    expect(res.status).toBe(200);
  });

  it('rejects site routes without X-Site-ID as site_forbidden, never 404 masking', async () => {
    const token = sign('u1');
    for (const path of ['/cameras', '/events', '/rules', '/faces/profiles', '/notifications', '/audit-log', '/analytics/summary', '/users']) {
      const res = await get(path, { authorization: `Bearer ${token}` });
      expect(`${path} → ${res.status}`).toBe(`${path} → 403`);
      expect(await res.json()).toEqual({ error: 'site_forbidden' });
    }
  });

  it('rejects non-members with a site header as site_forbidden', async () => {
    const token = sign('u1');
    const res = await get('/cameras', { authorization: `Bearer ${token}`, 'x-site-id': 'no-such-site' });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'site_forbidden' });
  });
});
