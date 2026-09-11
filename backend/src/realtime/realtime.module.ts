import { Module } from '@nestjs/common';
import { WebSocketGateway, WebSocketServer, OnGatewayConnection } from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';

// WS fan-out via Redis Pub/Sub in the full impl (03-architecture.md §2.10);
// M0 emits directly. Handshake requires a valid access token in `auth` (never query string).
@WebSocketGateway({ cors: { origin: (process.env.CORS_ORIGINS ?? 'https://sentinel.local').split(',') } })
export class RealtimeGateway implements OnGatewayConnection {
  @WebSocketServer() server!: Server;

  handleConnection(client: Socket) {
    const token = (client.handshake.auth as { token?: string } | undefined)?.token;
    if (!token) {
      client.disconnect(true);
      return;
    }
    // TODO(M0): verify RS256 JWT here before joining rooms.
  }

  emitEventNew(payload: unknown) { this.server?.emit('event:new', payload); }
  emitThreatAlert(payload: unknown) { this.server?.emit('threat:alert', payload); }
  emitFaceRecognition(payload: unknown) { this.server?.emit('face:recognition', payload); }
  emitNotificationSent(payload: unknown) { this.server?.emit('notification:sent', payload); }
  emitHealthUpdate(payload: unknown) { this.server?.emit('health:update', payload); }
}

@Module({ providers: [RealtimeGateway], exports: [RealtimeGateway] })
export class RealtimeModule {}
