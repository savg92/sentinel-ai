import { Inject, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { unlink } from 'fs/promises';
import Redis from 'ioredis';
import { CamerasModule } from '../cameras/cameras.module';
import { CamerasService } from '../cameras/cameras.service';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';
import { DbModule } from '../db/db.module';
import { readSecret } from '../common/secrets';

/** FR-STORE-03: daily pruning of event history past each camera's retention window. */
export const AUDIT_RETENTION_DAYS = Number(process.env.AUDIT_RETENTION_DAYS ?? 365);

@Injectable()
export class RetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(RetentionService.name);
  private worker?: Worker;

  constructor(
    @Optional() @Inject(PRISMA) private readonly prisma: Prisma,
    private readonly cameras: CamerasService,
  ) {}

  onModuleInit() {
    if (process.env.SKIP_REDIS === '1') return;
    const url = readSecret('REDIS_URL', '');
    if (!url) return;
    const connection = new Redis(url, { maxRetriesPerRequest: null });
    const queue = new Queue('retention', { connection });
    void queue.add('prune', {}, { repeat: { pattern: '0 3 * * *' }, jobId: 'daily-prune' }).catch((err: Error) => this.log.error(`repeatable prune: ${err.message}`));
    this.worker = new Worker('retention', () => this.prune(), { connection: connection.duplicate(), concurrency: 1 });
    this.worker.on('failed', (job, err) => this.log.error(`prune ${job?.id} failed: ${err.message}`));
  }

  async onModuleDestroy() {
    await this.worker?.close();
  }

  async prune(): Promise<{ cameras: number; deleted: number; auditDeleted: number; snapshotsDeleted: number }> {
    if (!this.prisma) {
      this.log.warn('prune skipped — no postgres (degraded mode)');
      return { cameras: 0, deleted: 0, auditDeleted: 0, snapshotsDeleted: 0 };
    }
    // Bookmarked events are exempt from pruning (06-api-spec §1.5).
    const bookmarks = await this.prisma.recordingBookmark.findMany({ select: { eventId: true, frigateRecordingId: true } });
    const kept = new Set<string>();
    for (const b of bookmarks) {
      if (b.eventId) kept.add(b.eventId);
      kept.add(b.frigateRecordingId);
    }
    let deleted = 0;
    let snapshotsDeleted = 0;
    const cameras = await this.cameras.list();
    for (const cam of cameras) {
      const cutoff = new Date(Date.now() - cam.retentionDays * 86400_000);
      const stale = await this.prisma.persistedEvent.findMany({
        where: { cameraId: cam.id, startTime: { lt: cutoff } },
        select: { id: true, frigateEventId: true },
        take: 5000,
      });
      const victims = stale.filter((e) => !kept.has(e.id) && !kept.has(e.frigateEventId));
      if (victims.length === 0) continue;
      const ids = victims.map((e) => e.id);
      const frigateIds = victims.map((e) => e.frigateEventId);
      const recs = await this.prisma.faceRecognition.findMany({
        where: { OR: [{ eventId: { in: ids } }, { eventId: { in: frigateIds } }] },
        select: { id: true, snapshotPath: true },
      });
      for (const r of recs) {
        if (r.snapshotPath) await unlink(r.snapshotPath).catch(() => null);
        snapshotsDeleted += 1;
      }
      await this.prisma.faceRecognition.deleteMany({ where: { OR: [{ eventId: { in: ids } }, { eventId: { in: frigateIds } }] } });
      const res = await this.prisma.persistedEvent.deleteMany({ where: { id: { in: ids } } });
      deleted += res.count;
    }
    const auditCutoff = new Date(Date.now() - AUDIT_RETENTION_DAYS * 86400_000);
    const audit = await this.prisma.auditEntry.deleteMany({ where: { createdAt: { lt: auditCutoff } } });
    this.log.log(`prune complete: ${deleted} event(s) past retention across ${cameras.length} camera(s), ${snapshotsDeleted} snapshot(s), ${audit.count} audit row(s) past ${AUDIT_RETENTION_DAYS}d`);
    return { cameras: cameras.length, deleted, auditDeleted: audit.count, snapshotsDeleted };
  }
}

@Module({ imports: [DbModule, CamerasModule], providers: [RetentionService], exports: [RetentionService] })
export class RetentionModule {}
