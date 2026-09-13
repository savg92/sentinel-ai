import { parseDfUsePercent } from './health.module';
import { clearPresence, touchPresence } from '../common/presence';
import { HealthService } from './health.module';

describe('parseDfUsePercent', () => {
  it('reads the Use% column of POSIX df output', () => {
    expect(parseDfUsePercent('Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 100 73 27 73% /data')).toBe(73);
  });

  it('returns 0 for garbage', () => {
    expect(parseDfUsePercent('')).toBe(0);
    expect(parseDfUsePercent('header only')).toBe(0);
    expect(parseDfUsePercent('a b c d e f\nx y z w na mnt')).toBe(0);
  });
});

describe('camera presence', () => {
  it('marks cameras online only on recent traffic', async () => {
    clearPresence();
    const prisma = {
      camera: {
        findMany: async () => [
          { id: 'c1', name: 'porch', frigateId: 'porch', rtspUrl: 'rtsp://x' },
          { id: 'c2', name: 'quiet', frigateId: 'quiet', rtspUrl: null },
        ],
      },
      persistedEvent: {
        groupBy: async () => [{ cameraId: 'c2', _max: { startTime: new Date('2026-01-01T00:00:00Z') } }],
      },
    };
    touchPresence('porch');
    const svc = new HealthService(prisma as never);
    const cams = await svc.cameras();
    expect(cams.find((c) => c.id === 'c1')).toMatchObject({ online: true, streamConfigured: true });
    expect(cams.find((c) => c.id === 'c2')).toMatchObject({ online: false, streamConfigured: false, lastSeen: '2026-01-01T00:00:00.000Z' });
    clearPresence();
  });
});
