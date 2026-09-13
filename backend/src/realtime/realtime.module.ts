import { Logger, Module } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { WebSocketGateway, WebSocketServer, OnGatewayConnection, OnGatewayInit } from '@nestjs/websockets';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import type { Server, Socket } from 'socket.io';
import { AuthModule } from '../auth/auth.module';
import { readSecret } from '../common/secrets';
import { HealthModule, HealthService } from '../health/health.module';
import { TenantModule, TenantService } from '../tenant/tenant.module';
import * as fs from 'fs';

function publicKey(): string {
  const file = process.env.JWT_PUBLIC_KEY_FILE;
  if (file && fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  return process.env.JWT_PUBLIC_KEY ?? 'dev-only-key';
}

// WS fan-out via Redis Pub/Sub (03-architecture.md §2.10) so every backend
// replica pushes to the same clients. Handshake requires a valid access token
// in `auth` (never query string, 07-security.md §2.2). A client that also sends
// `auth.siteId` for a site it belongs to joins the `site:{id}` room and
// receives per-site copies of event/threat/face/notification frames
// (06-api-spec.md §2); global frames keep flowing so existing clients are unaffected.
@WebSocketGateway({ cors: { origin: (process.env.CORS_ORIGINS ?? 'https://sentinel.local').split(',') } })
export class RealtimeGateway implements OnGatewayConnection, OnGatewayInit {
  private readonly log = new Logger(RealtimeGateway.name);
  @WebSocketServer() server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly tenants: TenantService,
    private readonly health: HealthService,
  ) {}

  afterInit(server: Server) {
    if (process.env.SKIP_REDIS === '1') return;
    const url = readSecret('REDIS_URL', '');
    if (!url) {
      this.log.warn('no REDIS_URL — single-replica WS fan-out');
      return;
    }
    const pub = new Redis(url, { maxRetriesPerRequest: null });
    const sub = pub.duplicate();
    server.adapter(createAdapter(pub, sub));
    this.log.log('ws redis adapter attached');
  }

  async handleConnection(client: Socket) {
    const auth = (client.handshake.auth as { token?: string; siteId?: string } | undefined) ?? {};
    if (!auth.token) {
      client.disconnect(true);
      return;
    }
    let sub = '';
    try {
      const payload = (await this.jwt.verifyAsync(auth.token, { publicKey: publicKey(), algorithms: ['RS256'] })) as { sub?: string };
      sub = payload?.sub ?? '';
    } catch {
      client.disconnect(true);
      return;
    }
    if (!sub) {
      client.disconnect(true);
      return;
    }
    // 06-api-spec §1.0 applies to the socket too: no site claim, no frames.
    // A connection without a valid membership joins nothing and is dropped,
    // so global broadcasts can never leak another site's events.
    if (!auth.siteId) {
      client.disconnect(true);
      return;
    }
    const role = (await this.tenants.roleFor(sub, auth.siteId).catch(() => null)) ?? (await this.tenants.bootstrapRole(sub, auth.siteId).catch(() => null));
    if (!role) {
      client.disconnect(true);
      return;
    }
    void client.join(`site:${auth.siteId}`);
    client.emit('health:update', await this.health.status().catch(() => null));
  }

  private toSite(payload: unknown): void {
    const cameraId = (payload as { cameraId?: string } | null)?.cameraId;
    if (!cameraId || !this.server) return;
    void this.tenants
      .siteForCamera(cameraId)
      .then((siteId) => {
        if (siteId) this.server.to(`site:${siteId}`).emit('event:new', payload);
      })
      .catch(() => null);
  }

  emitToSite(siteId: string, event: string, payload: unknown) {
    this.server?.to(`site:${siteId}`).emit(event, payload);
  }

  emitEventNew(payload: unknown) {
    this.server?.emit('event:new', payload);
    this.toSite(payload);
  }
  emitThreatAlert(payload: unknown) {
    this.server?.emit('threat:alert', payload);
    this.toSite(payload);
  }
  emitFaceRecognition(payload: unknown) {
    this.server?.emit('face:recognition', payload);
    this.toSite(payload);
  }
  emitNotificationSent(payload: unknown) {
    this.server?.emit('notification:sent', payload);
    this.toSite(payload);
  }
  emitHealthUpdate(payload: unknown) { this.server?.emit('health:update', payload); }
}

@Module({ imports: [AuthModule, TenantModule, HealthModule], providers: [RealtimeGateway], exports: [RealtimeGateway] })
export class RealtimeModule {}
