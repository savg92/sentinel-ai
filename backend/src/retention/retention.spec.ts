import { RetentionService } from './retention.module';

describe('RetentionService partitions', () => {
  it('ensures current plus next two months before pruning', async () => {
    const calls: unknown[][] = [];
    const prisma = {
      $executeRaw: async (...args: unknown[]) => {
        calls.push(args);
        return 1;
      },
      recordingBookmark: { findMany: async () => [] },
      persistedEvent: { findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
      faceRecognition: { findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
      auditEntry: { findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
    };
    const svc = new RetentionService(prisma as never, { list: async () => [] } as never);
    await svc.prune();
    expect(calls.length).toBe(3);
  });

  it('tolerates partition-ensure failures (prune still runs)', async () => {
    const prisma = {
      $executeRaw: async () => {
        throw new Error('no permission');
      },
      recordingBookmark: { findMany: async () => [] },
      persistedEvent: { findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
      faceRecognition: { findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
      auditEntry: { findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
    };
    const svc = new RetentionService(prisma as never, { list: async () => [] } as never);
    await expect(svc.prune()).resolves.toMatchObject({ cameras: 0, deleted: 0 });
  });
});

describe('RetentionService.prune', () => {
  it('exempts bookmarked events and cleans their snapshots', async () => {
    const events = [
      { id: 'old', frigateEventId: 'old', cameraId: 'c1', startTime: new Date('2020-01-01') },
      { id: 'kept', frigateEventId: 'kept', cameraId: 'c1', startTime: new Date('2020-01-01') },
    ];
    const recs = [{ id: 'r1', eventId: 'old', snapshotPath: '/tmp/does-not-exist.jpg' }];
    const prisma = {
      recordingBookmark: {
        findMany: async () => [{ eventId: 'kept', frigateRecordingId: 'kept' }],
      },
      persistedEvent: {
        findMany: async () => events,
        deleteMany: async ({ where }: { where: { id: { in: string[] } } }) => {
          const ids = where.id.in;
          for (let i = events.length - 1; i >= 0; i -= 1) if (ids.includes(events[i].id)) events.splice(i, 1);
          return { count: ids.length };
        },
      },
      faceRecognition: {
        findMany: async () => recs,
        deleteMany: async () => {
          const n = recs.length;
          recs.length = 0;
          return { count: n };
        },
      },
      auditEntry: {
        findMany: async () => [{ siteId: 's1' }],
        deleteMany: async () => ({ count: 0 }),
      },
    };
    const cameras = { list: async () => [{ id: 'c1', retentionDays: 90, siteId: 's1' }] };
    const svc = new RetentionService(prisma as never, cameras as never);
    const out = await svc.prune();
    expect(out.deleted).toBe(1);
    expect(out.snapshotsDeleted).toBe(1);
    expect(events.map((e) => e.id)).toEqual(['kept']);
  });
});
