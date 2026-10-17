import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { correlationMiddleware } from './common/correlation';
import { RedisThrottlerStorage, ThrottlerStorageModule } from './common/throttle-redis';
import { AnalyticsModule } from './analytics/analytics.module';
import { AreasModule } from './areas/areas.module';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './auth/jwt.guard';
import { CamerasModule } from './cameras/cameras.module';
import { DbModule } from './db/db.module';
import { EventsModule } from './events/events.module';
import { FacesModule } from './faces/faces.module';
import { HealthModule } from './health/health.module';
import { IngestModule } from './ingest/ingest.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PipelineModule } from './pipeline/pipeline.module';
import { RealtimeModule } from './realtime/realtime.module';
import { RetentionModule } from './retention/retention.module';
import { RulesModule } from './rules/rules.module';
import { TenantModule } from './tenant/tenant.module';
import { TenantGuard, TenantInterceptor } from './tenant/tenant.module';
import { UsersModule } from './users/users.module';
import { ZonesModule } from './zones/zones.module';
import { AuditModule } from './audit/audit.module';

@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      imports: [ThrottlerStorageModule],
      useFactory: (storage: RedisThrottlerStorage) => ({ throttlers: [{ ttl: 60_000, limit: 100 }], storage }),
      inject: [RedisThrottlerStorage],
    }),
    DbModule,
    AnalyticsModule,
    AreasModule,
    AuthModule,
    CamerasModule,
    EventsModule,
    FacesModule,
    HealthModule,
    IngestModule,
    PipelineModule,
    RealtimeModule,
    RetentionModule,
    RulesModule,
    ZonesModule,
    NotificationsModule,
    AuditModule,
    TenantModule,
    UsersModule,
  ],
  providers: [
    RedisThrottlerStorage,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: TenantGuard },
    { provide: APP_INTERCEPTOR, useClass: TenantInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(correlationMiddleware).forRoutes('*');
  }
}
