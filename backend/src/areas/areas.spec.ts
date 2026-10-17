import { AreasService } from './areas.module';

const SITE = '00000000-0000-0000-0000-000000000001';
const AREA = 'aaaaaaaa-0000-4000-8000-000000000001';

function mockPrisma() {
  const store = {
    areas: [{ id: AREA, name: 'Front yard', siteId: SITE }],
    // Shared membership: cam1 sits in the area, cam2 nowhere.
    links: [{ areaId: AREA, cameraId: '11111111-0000-4000-8000-000000000001' }],
    cameras: [
      { id: '11111111-0000-4000-8000-000000000001', name: 'cam1' },
      { id: '22222222-0000-4000-8000-000000000002', name: 'cam2' },
    ],
  };
  return {
    store,
    prisma: {
      area: {
        findMany: async () => store.areas,
        create: async ({ data }: { data: { name: string; siteId: string | null } }) => ({ id: 'new', ...data }),
        findUnique: async ({ where }: { where: { id: string } }) => store.areas.find((a) => a.id === where.id) ?? null,
        update: async ({ where, data }: { where: { id: string }; data: { name: string } }) => ({ ...store.areas[0], ...data, id: where.id }),
        delete: async () => ({ id: AREA }),
      },
      camera: {
        findMany: async ({ where }: { where?: { id?: { in: string[] } } }) =>
          store.cameras.filter((c) => !where?.id || where.id.in.includes(c.id)),
        findUnique: async ({ where }: { where: { id: string } }) =>
          [...store.cameras.map((c) => ({ ...c, siteId: SITE })), ...store.areas.map((a) => ({ ...a, siteId: SITE }))].find(
            (r) => r.id === where.id,
          ) ?? null,
      },
      cameraArea: {
        findMany: async ({ where }: { where: { areaId?: { in: string[] }; cameraId?: string } }) => {
          let links = store.links;
          if (where.areaId) links = links.filter((l) => where.areaId?.in.includes(l.areaId));
          if (where.cameraId) links = links.filter((l) => l.cameraId === where.cameraId);
          return links;
        },
        upsert: async ({ create }: { create: { areaId: string; cameraId: string } }) => {
          if (!store.links.some((l) => l.areaId === create.areaId && l.cameraId === create.cameraId)) {
            store.links.push(create);
          }
          return create;
        },
        deleteMany: async ({ where }: { where: { areaId: string; cameraId: string } }) => {
          const before = store.links.length;
          store.links = store.links.filter((l) => !(l.areaId === where.areaId && l.cameraId === where.cameraId));
          return { count: before - store.links.length };
        },
      },
    },
  };
}

describe('AreasService', () => {
  it('lists areas with their cameras', async () => {
    const { prisma } = mockPrisma();
    const svc = new AreasService(prisma as never);
    const areas = await svc.list(SITE);
    expect(areas).toHaveLength(1);
    expect(areas[0].cameras).toEqual([{ id: '11111111-0000-4000-8000-000000000001', name: 'cam1' }]);
  });

  it('creates scoped to the site and rejects cross-site deletes', async () => {
    const { prisma } = mockPrisma();
    const svc = new AreasService(prisma as never);
    const created = await svc.create('Garage', SITE);
    expect(created.siteId).toBe(SITE);
    await expect(svc.remove(AREA, 'other-site')).rejects.toThrow();
    await expect(svc.remove(AREA, SITE)).resolves.toEqual({ id: AREA, deleted: true });
  });

  it('reports deleted:false for unknown ids', async () => {
    const { prisma } = mockPrisma();
    const svc = new AreasService(prisma as never);
    await expect(svc.remove('bbbbbbbb-0000-4000-8000-000000000002', SITE)).resolves.toEqual({
      id: 'bbbbbbbb-0000-4000-8000-000000000002',
      deleted: false,
    });
  });

  it('shares cameras across areas and unassigns without deleting', async () => {
    const { prisma, store } = mockPrisma();
    const svc = new AreasService(prisma as never);
    // cam2 joins the area; cam1 (already in) re-adds idempotently.
    await svc.addCamera(AREA, '22222222-0000-4000-8000-000000000002', SITE);
    await svc.addCamera(AREA, '11111111-0000-4000-8000-000000000001', SITE);
    expect(store.links).toHaveLength(2);
    await svc.removeCamera(AREA, '11111111-0000-4000-8000-000000000001', SITE);
    expect(store.links).toEqual([{ areaId: AREA, cameraId: '22222222-0000-4000-8000-000000000002' }]);
    // The camera row itself is untouched.
    expect(store.cameras).toHaveLength(2);
  });

  it('rejects unknown or cross-site membership', async () => {
    const { prisma } = mockPrisma();
    const svc = new AreasService(prisma as never);
    await expect(svc.addCamera(AREA, 'nope', SITE)).rejects.toThrow();
    await expect(svc.addCamera(AREA, '11111111-0000-4000-8000-000000000001', 'other-site')).rejects.toThrow();
  });
});
