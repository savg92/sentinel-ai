import { Logger, Module } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { WebSocketGateway, WebSocketServer, OnGatewayConnection, OnGatewayInit } from '@nestjs/websockets';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import type { Server, Socket } from 'socket.io';
import { AuthModule } from '../auth/auth.module';
import { readSecret } from '../common/secrets';
import * as fs from 'fs';

function publicKey(): string {
  const file = process.env.JWT_PUBLIC_KEY_FILE;
  if (file && fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  return process.env.JWT_PUBLIC_KEY ?? 'dev-only-key';
}

// WS fan-out via Redis Pub/Sub (03-architecture.md §2.10) so every backend
// replica pushes to the same clients. Handshake requires a valid access token
// in `auth` (never query string, 07-security.md §2.2).
@WebSocketGateway({ cors: { origin: (process.env.CORS_ORIGINS ?? 'https://sentinel.local').split(',') } })
export class RealtimeGateway implements OnGatewayConnection, OnGatewayInit {
  private readonly log = new Logger(RealtimeGateway.name);
  @WebSocketServer() server!: Server;

  constructor(private readonly jwt: JwtService) {}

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
    const token = (client.handshake.auth as { token?: string } | undefined)?.token;
    if (!token) {
      client.disconnect(true);
      return;
    }
    try {
      await this.jwt.verifyAsync(token, { publicKey: publicKey(), algorithms: ['RS256'] });
    } catch {
      client.disconnect(true);
    }
  }

  emitEventNew(payload: unknown) { this.server?.emit('event:new', payload); }
  emitThreatAlert(payload: unknown) { this.server?.emit('threat:alert', payload); }
  emitFaceRecognition(payload: unknown) { this.server?.emit('face:recognition', payload); }
  emitNotificationSent(payload: unknown) { this.server?.emit('notification:sent', payload); }
  emitHealthUpdate(payload: unknown) { this.server?.emit('health:update', payload); }
}

@Module({ imports: [AuthModule], providers: [RealtimeGateway], exports: [RealtimeGateway] })
export class RealtimeModule {}
