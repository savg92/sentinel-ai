import { CamerasService } from './cameras.service';

const PORCH = '9af52f4a-b431-4dab-a8da-1b6585ffcd80';
const SITE = '00000000-0000-0000-0000-000000000001';
const AREA = 'aaaaaaaa-0000-4000-8000-000000000001';
const AREA2 = 'bbbbbbbb-0000-4000-8000-000000000002';

// Regression: deleting a camera with detection history must remove its
// dependent Sentinel rows first. The FKs are NO ACTION, so a bare
// camera.delete throws P2003 while the API still reported success.
describe('CamerasService.remove', () => {
  function mockPrisma(row: unknown) {
    const ops: string[] = [];
    return {
      ops,
      prisma: {
        camera: {
          findUnique: async () => row,
          delete: async () => {
            ops.push('camera.delete');
            return row;
          },
        },
        recordingBookmark: {
          deleteMany: async () => {
            ops.push('recordingBookmark.deleteMany');
            return { count: 38 };
          },
        },
        notification: {
          deleteMany: async () => {
            ops.push('notification.deleteMany');
            return { count: 0 };
          },
        },
        persistedEvent: {
          deleteMany: async () => {
            ops.push('persistedEvent.deleteMany');
            return { count: 1 };
          },
        },
      },
    };
  }

  it('deletes dependents before the camera', async () => {
    const { prisma, ops } = mockPrisma({ id: PORCH, siteId: SITE });
    const svc = new CamerasService(prisma as never);
    await expect(svc.remove(PORCH, SITE)).resolves.toEqual({ id: PORCH, deleted: true });
    // Sequential (the ambient request transaction's client exposes no
    // $transaction) — dependents first so the camera delete never hits P2003.
    expect(ops).toEqual([
      'recordingBookmark.deleteMany',
      'notification.deleteMany',
      'persistedEvent.deleteMany',
      'camera.delete',
    ]);
  });

  it('reports deleted:false for unknown ids instead of throwing', async () => {
    const { prisma } = mockPrisma(null);
    const svc = new CamerasService(prisma as never);
    await expect(svc.remove(PORCH, SITE)).resolves.toEqual({ id: PORCH, deleted: false });
  });
});

describe('CamerasService area assignment', () => {
  it('ignores stale single areaId — membership lives on the areas endpoints', async () => {
    const updated: Record<string, unknown> = {};
    const prisma = {
      camera: {
        findUnique: async () => ({ id: PORCH, siteId: SITE }),
        update: async ({ data }: { data: Record<string, unknown> }) => {
          Object.assign(updated, data);
          return { id: PORCH, siteId: SITE };
        },
      },
      cameraArea: { findMany: async () => [] },
    };
    const svc = new CamerasService(prisma as never);
    await svc.update(PORCH, { areaId: AREA } as never, SITE);
    expect(updated).not.toHaveProperty('areaId');
  });

  it('rejects redacted credentials on create and update', async () => {
    const prisma = { camera: { findUnique: async () => ({ id: PORCH, siteId: SITE }) } };
    const svc = new CamerasService(prisma as never);
    await expect(
      svc.create({ name: 'x', frigateId: 'x', rtspUrl: 'http://***:***@h/v', sourceType: 'rtsp', retentionDays: 90 }),
    ).rejects.toThrow('redacted credentials');
    await expect(svc.update(PORCH, { rtspUrl: 'http://***:***@h/v' }, SITE)).rejects.toThrow('redacted credentials');
  });

  it('reprovision refuses bricked stored URLs with guidance', async () => {
    const prisma = {
      camera: { findUnique: async () => ({ id: PORCH, siteId: SITE, rtspUrl: 'http://***:***@h/v' }) },
      cameraArea: { findMany: async () => [] },
    };
    const svc = new CamerasService(prisma as never);
    const res = await svc.reprovision(PORCH, SITE);
    expect(res.provisioning.ok).toBe(false);
    expect(res.provisioning.reason).toContain('re-enter the full URL');
  });
});
