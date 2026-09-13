import { Body, Controller, Get, Inject, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit, Optional, Param, Post, Put, Query, BadRequestException } from '@nestjs/common';
import { IsBoolean, IsInt, IsObject, IsOptional, Min } from 'class-validator';
import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import nodemailer from 'nodemailer';
import type { Prisma as PrismaTypes } from '@prisma/client';
import { EventsModule } from '../events/events.module';
import { EventsService } from '../events/events.service';
import { RealtimeModule, RealtimeGateway } from '../realtime/realtime.module';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';
import { DbModule } from '../db/db.module';
import { readSecret } from '../common/secrets';
import { decryptConfig, encryptConfig } from '../common/config-crypto';
import { publishSentinel, publishSite, siteTopic } from '../common/mqtt-pub';
import { PluginRegistry } from '../plugins/plugins.module';
import { PluginsModule } from '../plugins/plugins.module';
import { TenantModule, TenantService } from '../tenant/tenant.module';
import { SiteId } from '../tenant/site-id';
import { RequireCapability } from '../tenant/tenant.module';

export const NOTIFY_QUEUE = 'NOTIFY_QUEUE';
export const NOTIFY_CONNECTION = 'NOTIFY_CONNECTION';
// M1 core: telegram, email, push. M4 expansion: sms, discord, slack, mqtt, webhook.
export const CHANNELS = ['telegram', 'email', 'push', 'sms', 'discord', 'slack', 'mqtt', 'webhook'] as const;
export type Channel = (typeof CHANNELS)[number];

export interface NotifyJob {
  eventId: string;
  cameraId: string;
  objectType: string;
  score: number;
  reasons: string[];
  requestId?: string;
}

/** Per-locale alert headline templates (ADR-011: UI + outbound bodies localized). */
export const ALERT_LOCALES = ['en', 'es', 'de'] as const;

export function alertText(locale: string | undefined, job: NotifyJob | undefined, cameraId: string): string {
  const score = job?.score ?? 0;
  const objectType = job?.objectType ?? 'test';
  switch (locale) {
    case 'es':
      return `Sentinel AI — ${objectType} @ ${cameraId} (puntuación ${score})`;
    case 'de':
      return `Sentinel AI — ${objectType} @ ${cameraId} (Wert ${score})`;
    default:
      return `Sentinel AI — ${objectType} @ ${cameraId} (score ${score})`;
  }
}

export function channelLocale(config: Record<string, unknown>): string {
  const locale = config.locale;
  return typeof locale === 'string' && (ALERT_LOCALES as readonly string[]).includes(locale) ? locale : 'en';
}

/** Pure payload builders — unit-tested, transport lives in send(). */
export function discordPayload(text: string): { content: string } {
  return { content: text };
}

export function slackPayload(text: string): { text: string } {
  return { text };
}

export function twilioBody(to: string, from: string, text: string): string {
  return new URLSearchParams({ To: to, From: from, Body: text }).toString();
}

export function twilioAuthHeader(accountSid: string, authToken: string): string {
  return `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`;
}

export function mqttAlertTopic(job: NotifyJob | undefined, cameraId: string, siteId: string | null, topic?: string): string {
  void job;
  return topic ?? siteTopic(siteId, 'alerts', cameraId);
}

export function webhookPayload(job: NotifyJob | undefined, cameraId: string, text: string): Record<string, unknown> {
  return {
    cameraId,
    eventId: job?.eventId ?? null,
    objectType: job?.objectType ?? 'test',
    score: job?.score ?? 0,
    reasons: job?.reasons ?? [],
    text,
  };
}

/** FR-NFS-03: at most 1 alert per camera per 60s, unless the score jumped significantly (+10). */
export function shouldNotify(lastSentAtMs: number | null, lastScore: number, score: number, nowMs: number): boolean {
  if (lastSentAtMs === null) return true;
  if (nowMs - lastSentAtMs >= 60_000) return true;
  return score >= lastScore + 10;
}

/** Required config keys per channel (ADR-012): validated at configure time, never at send time. */
export const REQUIRED_CONFIG: Record<string, string[]> = {
  telegram: ['chatId'],
  email: ['to'],
  push: ['webhookUrl'],
  sms: ['accountSid', 'to', 'from'],
  discord: ['webhookUrl'],
  slack: ['webhookUrl'],
  mqtt: [],
  webhook: [],
};

/** Optional keys every channel accepts (`locale` renders alert bodies per ADR-011). */
export const OPTIONAL_CONFIG: Record<string, string[]> = {
  telegram: ['locale'],
  email: ['locale'],
  push: ['locale'],
  sms: ['locale', 'authToken'],
  discord: ['locale'],
  slack: ['locale'],
  mqtt: ['locale', 'topic'],
  webhook: ['locale', 'url', 'webhookUrl', 'method', 'headers'],
};

interface ChannelRow {
  channel: string;
  enabled: boolean;
  config: Record<string, unknown>;
  threshold: number;
}

@Injectable()
export class NotificationsService {
  private readonly log = new Logger(NotificationsService.name);
  private readonly memoryChannels = new Map<string, ChannelRow>();
  private readonly memoryLast = new Map<string, { at: number; score: number }>();

  constructor(
    @Optional() @Inject(PRISMA) private readonly prisma: Prisma,
    private readonly events: EventsService,
    private readonly gateway: RealtimeGateway,
    private readonly plugins: PluginRegistry,
    @Optional() private readonly tenants?: TenantService,
  ) {
    for (const channel of CHANNELS) {
      const name = channel as string;
      this.plugins.register({
        name,
        requiredConfig: REQUIRED_CONFIG[name] ?? [],
        optionalConfig: OPTIONAL_CONFIG[name] ?? [],
        sender: (config, text, job) => this.sendBuiltin(name, config, text, job),
      });
    }
  }

  private async siteOf(cameraId: string): Promise<string | null> {
    try {
      return (await this.tenants?.siteForCamera(cameraId)) ?? null;
    } catch {
      return null;
    }
  }

  private async getChannel(channel: string): Promise<ChannelRow> {
    if (this.prisma) {
      const row = await this.prisma.notificationChannel.findUnique({ where: { channel } });
      if (row) return { channel, enabled: row.enabled, config: decryptConfig((row.config as Record<string, unknown>) ?? {}), threshold: row.threshold };
    } else {
      const mem = this.memoryChannels.get(channel);
      if (mem) return mem;
    }
    return { channel, enabled: false, config: {}, threshold: 70 };
  }

  /** List channels with enabled/rate-limit state — secrets are never serialized (07-security.md §3). */
  async channels() {
    const out = [];
    for (const channel of CHANNELS) {
      const c = await this.getChannel(channel);
      out.push({
        channel,
        enabled: c.enabled,
        threshold: c.threshold,
        configured: Object.keys(c.config).length > 0,
        requiredConfig: REQUIRED_CONFIG[channel] ?? [],
      });
    }
    return out;
  }

  async configure(channel: string, dto: { enabled?: boolean; config?: Record<string, unknown>; threshold?: number }) {
    const plugin = this.plugins.get(channel);
    if (!plugin) throw new BadRequestException(`unknown channel: ${channel}`);
    if (this.prisma) {
      const cur = await this.getChannel(channel);
      const merged = { ...cur.config, ...(dto.config ?? {}) };
      if (dto.enabled ?? cur.enabled) this.plugins.validate(channel, merged);
      const sealed = encryptConfig(merged) as PrismaTypes.InputJsonValue;
      await this.prisma.notificationChannel.upsert({
        where: { channel },
        update: {
          ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
          ...(dto.config ? { config: sealed } : {}),
          ...(dto.threshold !== undefined ? { threshold: dto.threshold } : {}),
        },
        create: { channel, enabled: dto.enabled ?? false, config: (dto.config ? sealed : {}) as PrismaTypes.InputJsonValue, threshold: dto.threshold ?? 70 },
      });
    } else {
      const cur = await this.getChannel(channel);
      const merged = { ...cur.config, ...(dto.config ?? {}) };
      const enabled = dto.enabled ?? cur.enabled;
      if (enabled) this.plugins.validate(channel, merged);
      this.memoryChannels.set(channel, {
        channel,
        enabled,
        config: dto.config ?? cur.config,
        threshold: dto.threshold ?? cur.threshold,
      });
    }
    return this.channels();
  }

  async history(filters: { camera?: string; channel?: string; siteId?: string }) {
    if (!this.prisma) return [];
    let cameraIds: string[] | undefined;
    if (filters.siteId) {
      const cams = await this.prisma.camera.findMany({ where: { siteId: filters.siteId }, select: { id: true } });
      cameraIds = cams.map((c) => c.id);
      if (filters.camera && !cameraIds.includes(filters.camera)) return [];
    }
    return this.prisma.notification.findMany({
      where: {
        ...(filters.camera ? { cameraId: filters.camera } : {}),
        ...(cameraIds && !filters.camera ? { cameraId: { in: cameraIds } } : {}),
        ...(filters.channel ? { channel: filters.channel } : {}),
      },
      orderBy: { sentAt: 'desc' },
      take: 200,
    });
  }

  async testSend(channel: string): Promise<{ channel: string; ok: boolean; detail: string }> {
    const c = await this.getChannel(channel);
    if (!c.enabled) return { channel, ok: false, detail: 'channel disabled' };
    const locale = channelLocale(c.config);
    const probe: NotifyJob = { eventId: 'test', cameraId: 'test', objectType: 'test', score: 0, reasons: [] };
    try {
      await this.send(channel, c.config, `${alertText(locale, probe, probe.cameraId)} — OK`);
      return { channel, ok: true, detail: 'sent' };
    } catch (err) {
      return { channel, ok: false, detail: (err as Error).message };
    }
  }

  /** Deliver an alert across all eligible channels (FR-NFS-01). A channel
   *  failure never blocks the others — each is an independent plugin (FR-NFS-04). */
  async notify(job: NotifyJob): Promise<void> {
    const siteId = await this.siteOf(job.cameraId);
    return this.transactFor(siteId, () => this.notifyInner(job));
  }

  private transactFor<T>(siteId: string | null, fn: () => Promise<T>): Promise<T> {
    if (!this.tenants) return fn();
    return this.tenants.transact(siteId, fn);
  }

  private async notifyInner(job: NotifyJob): Promise<void> {
    for (const channel of CHANNELS) {
      const c = await this.getChannel(channel);
      if (!c.enabled || job.score < c.threshold) continue;

      const last = await this.lastFor(job.cameraId, channel);
      if (!shouldNotify(last?.at ?? null, last?.score ?? 0, job.score, Date.now())) {
        await this.record(job, channel, 'rate_limited');
        continue;
      }
      try {
        await this.send(channel, c.config, this.format(job, channelLocale(c.config)), job);
        await this.record(job, channel, 'sent');
        const siteId = await this.siteOf(job.cameraId);
        publishSite(siteId, ['events', 'notification_sent'], { eventId: job.eventId, channel, status: 'sent', requestId: job.requestId ?? job.eventId });
        this.gateway.emitNotificationSent({ eventId: job.eventId, channel, status: 'sent' });
      } catch (err) {
        this.log.error(`${channel} send failed: ${(err as Error).message}`);
        await this.record(job, channel, 'failed');
        this.gateway.emitNotificationSent({ eventId: job.eventId, channel, status: 'failed' });
      }
    }
  }

  private format(job: NotifyJob, locale?: string): string {
    return `${alertText(locale, job, job.cameraId)}\n${job.reasons.join('\n')}`;
  }

  /** Most recent delivery for this camera+channel, with the score that triggered it. */
  private async lastFor(cameraId: string, channel: string): Promise<{ at: number; score: number } | null> {
    if (this.prisma) {
      const row = await this.prisma.notification.findFirst({ where: { cameraId, channel }, orderBy: { sentAt: 'desc' } });
      if (!row) return null;
      const evt = await this.events.get(row.eventId);
      return { at: row.sentAt.getTime(), score: evt?.threatScore ?? 0 };
    }
    return this.memoryLast.get(`${cameraId}:${channel}`) ?? null;
  }

  private async record(job: NotifyJob, channel: string, status: string): Promise<void> {
    if (this.prisma) {
      await this.prisma.notification
        .create({ data: { eventId: job.eventId, cameraId: job.cameraId, channel, status } })
        .catch((err: Error) => this.log.error(`notification persist failed: ${err.message}`));
      return;
    }
    if (status === 'sent') this.memoryLast.set(`${job.cameraId}:${channel}`, { at: Date.now(), score: job.score });
  }

  /** Registry-backed dispatch (ADR-012): every channel, built-in or future, sends through its plugin. */
  async send(channel: string, config: Record<string, unknown>, text: string, job?: NotifyJob): Promise<void> {
    const plugin = this.plugins.get(channel);
    if (!plugin) throw new BadRequestException(`unknown channel: ${channel}`);
    await plugin.sender(config, text, job);
  }

  private async sendBuiltin(channel: string, config: Record<string, unknown>, text: string, job?: NotifyJob): Promise<void> {
    if (channel === 'telegram') {
      const botToken = (config.botToken as string) || readSecret('TELEGRAM_BOT_TOKEN', '');
      const chatId = config.chatId as string;
      if (!botToken || !chatId) throw new Error('telegram requires config.chatId (bot token from secrets)');
      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text }),
      });
      if (!res.ok) throw new Error(`telegram ${res.status}`);
      return;
    }
    if (channel === 'email') {
      const to = config.to as string;
      if (!to) throw new Error('email requires config.to');
      // secrets/smtp_credentials.txt holds JSON {host,port,secure,user,pass,from}.
      const smtp = JSON.parse(readSecret('SMTP_CREDENTIALS', '{}')) as {
        host?: string; port?: number; secure?: boolean; user?: string; pass?: string; from?: string;
      };
      if (!smtp.host) throw new Error('smtp credentials not configured (see secrets/smtp_credentials.txt)');
      const transport = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port ?? 587,
        secure: smtp.secure ?? false,
        auth: smtp.user ? { user: smtp.user, pass: smtp.pass ?? '' } : undefined,
      });
      await transport.sendMail({ from: smtp.from ?? 'sentinel@localhost', to, subject: 'Sentinel AI alert', text });
      return;
    }
    if (channel === 'push') {
      // Generic webhook push (ntfy-style). Native push providers land here behind the same interface.
      const webhookUrl = config.webhookUrl as string;
      if (!webhookUrl) throw new Error('push requires config.webhookUrl');
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Sentinel AI alert', message: text }),
      });
      if (!res.ok) throw new Error(`push webhook ${res.status}`);
      return;
    }
    if (channel === 'sms') {
      // Twilio Programmable SMS. SID/from-number in channel config; auth token
      // prefers config.authToken, falls back to the TWILIO_AUTH_TOKEN secret.
      const accountSid = (config.accountSid as string) || readSecret('TWILIO_ACCOUNT_SID', '');
      const authToken = (config.authToken as string) || readSecret('TWILIO_AUTH_TOKEN', '');
      const to = config.to as string;
      const from = config.from as string;
      if (!accountSid || !authToken || !to || !from) throw new Error('sms requires config {accountSid, to, from} + authToken (or TWILIO_* secrets)');
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: twilioAuthHeader(accountSid, authToken) },
        body: twilioBody(to, from, text),
      });
      if (!res.ok) throw new Error(`twilio sms ${res.status}`);
      return;
    }
    if (channel === 'discord') {
      const webhookUrl = config.webhookUrl as string;
      if (!webhookUrl) throw new Error('discord requires config.webhookUrl');
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(discordPayload(text)),
      });
      if (!res.ok) throw new Error(`discord ${res.status}`);
      return;
    }
    if (channel === 'slack') {
      const webhookUrl = config.webhookUrl as string;
      if (!webhookUrl) throw new Error('slack requires config.webhookUrl');
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(slackPayload(text)),
      });
      if (!res.ok) throw new Error(`slack ${res.status}`);
      return;
    }
    if (channel === 'mqtt') {
      // Fan out to local MQTT subscribers (automation hubs, HA) under a
      // per-site, per-camera topic. Delivery is broker-accepted; the bus is reliable LAN.
      const cameraId = job?.cameraId ?? 'unknown';
      const siteId = job ? await this.siteOf(cameraId) : null;
      const payload = { ...webhookPayload(job, cameraId, text), at: new Date().toISOString() };
      const override = config.topic as string | undefined;
      if (override) publishSentinel(override, { ...payload, siteId });
      else publishSite(siteId, ['alerts', cameraId], payload);
      return;
    }
    if (channel === 'webhook') {
      const url = (config.url as string) || (config.webhookUrl as string);
      if (!url) throw new Error('webhook requires config.url');
      const res = await fetch(url, {
        method: (config.method as string) ?? 'POST',
        headers: { 'Content-Type': 'application/json', ...((config.headers as Record<string, string>) ?? {}) },
        body: JSON.stringify(webhookPayload(job, job?.cameraId ?? 'unknown', text)),
      });
      if (!res.ok) throw new Error(`webhook ${res.status}`);
      return;
    }
    throw new Error(`unknown channel: ${channel}`);
  }
}

@Injectable()
export class NotifyWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(NotifyWorkerService.name);
  private worker?: Worker;

  constructor(
    private readonly notifications: NotificationsService,
    @Optional() @Inject(NOTIFY_CONNECTION) private readonly connection: Redis | null,
  ) {}

  onModuleInit() {
    if (!this.connection) {
      this.log.warn('no redis — notify jobs run inline via NotificationsService');
      return;
    }
    this.worker = new Worker('notifications', async (job) => this.notifications.notify(job.data as NotifyJob), {
      connection: this.connection,
      concurrency: 3,
    });
    this.worker.on('failed', (job, err) => this.log.error(`notify job ${job?.id} failed: ${err.message}`));
  }

  async onModuleDestroy() {
    await this.worker?.close();
  }
}

class ConfigureDto {
  @IsBoolean() @IsOptional() enabled?: boolean;
  @IsObject() @IsOptional() config?: Record<string, unknown>;
  @IsInt() @Min(0) @IsOptional() threshold?: number;
}

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('channels') channels() {
    return this.notifications.channels();
  }

  @Put('channels/:channel')
  @RequireCapability('channels.manage')
  configure(@Param('channel') channel: string, @Body() dto: ConfigureDto) {
    return this.notifications.configure(channel, dto);
  }

  @Post('channels/:channel/test')
  @RequireCapability('channels.manage')
  test(@Param('channel') channel: string) {
    return this.notifications.testSend(channel);
  }

  @Get() history(@SiteId() siteId: string, @Query('camera') camera?: string, @Query('channel') channel?: string) {
    return this.notifications.history({ camera, channel, siteId });
  }
}

@Module({
  imports: [DbModule, EventsModule, RealtimeModule, TenantModule, PluginsModule],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotifyWorkerService,
    {
      provide: NOTIFY_CONNECTION,
      useFactory: (): Redis | null => {
        if (process.env.SKIP_REDIS === '1') return null;
        const url = readSecret('REDIS_URL', '');
        if (!url) return null;
        return new Redis(url, { maxRetriesPerRequest: null });
      },
    },
    {
      provide: NOTIFY_QUEUE,
      useFactory: (connection: Redis | null): Queue<NotifyJob> | null => {
        if (!connection) return null;
        return new Queue<NotifyJob>('notifications', { connection });
      },
      inject: [NOTIFY_CONNECTION],
    },
  ],
  exports: [NotificationsService, NOTIFY_QUEUE],
})
export class NotificationsModule {}
