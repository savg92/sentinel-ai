import { ExecutionContext } from '@nestjs/common';
import { IS_PUBLIC_KEY } from '../auth/jwt.guard';
import { NO_SITE_KEY, REQUIRE_CAPABILITY_KEY, TenantGuard, TenantService } from './tenant.module';

const wired = (overrides: { public?: boolean; noSite?: boolean; capabilities?: string[]; headers?: Record<string, string>; role?: string | null; bootstrap?: string | null }) => {
  const tenants = new TenantService(null);
  tenants.roleFor = async () => overrides.role ?? null;
  tenants.bootstrapRole = async () => overrides.bootstrap ?? null;
  const reflector = {
    getAllAndOverride: (key: string) => {
      if (key === IS_PUBLIC_KEY) return overrides.public ?? false;
      if (key === NO_SITE_KEY) return overrides.noSite ?? false;
      if (key === REQUIRE_CAPABILITY_KEY) return overrides.capabilities ?? [];
      return undefined;
    },
  };
  const jwt = { decode: () => ({ sub: 'u1' }) };
  const req: { headers: Record<string, string>; tenant?: unknown } = { headers: overrides.headers ?? {} };
  const ctx = { getHandler: () => 'h', getClass: () => 'C', switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
  const guard = new TenantGuard(reflector as never, jwt as never, tenants);
  return { guard, req };
};

const forbidden = async (guard: TenantGuard, ctx: ExecutionContext) => {
  await expect(guard.canActivate(ctx)).rejects.toMatchObject({ status: 403 });
};

describe('TenantGuard (FR-MT-02/03)', () => {
  it('lets public routes through untouched', async () => {
    const { guard, req } = wired({ public: true });
    const ctx = { getHandler: () => 'h', getClass: () => 'C', switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it('rejects missing bearer tokens with site_forbidden', async () => {
    const { guard } = wired({ headers: { 'x-site-id': 's1' } });
    const req = { headers: { 'x-site-id': 's1' } };
    const ctx = { getHandler: () => 'h', getClass: () => 'C', switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
    try {
      await guard.canActivate(ctx);
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toMatchObject({ status: 403, response: { error: 'site_forbidden' } });
    }
  });

  it('rejects requests without X-Site-ID', async () => {
    const { guard } = wired({ headers: { authorization: 'Bearer t' } });
    const req = { headers: { authorization: 'Bearer t' } };
    const ctx = { getHandler: () => 'h', getClass: () => 'C', switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
    await forbidden(guard, ctx);
  });

  it('rejects non-members (never 404 masking)', async () => {
    const { guard } = wired({ headers: { authorization: 'Bearer t', 'x-site-id': 's1' }, role: null });
    const req = { headers: { authorization: 'Bearer t', 'x-site-id': 's1' } };
    const ctx = { getHandler: () => 'h', getClass: () => 'C', switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
    await forbidden(guard, ctx);
  });

  it('attaches tenant context for members', async () => {
    const { guard, req } = wired({ headers: { authorization: 'Bearer t', 'x-site-id': 's1' }, role: 'Viewer' });
    const ctx = { getHandler: () => 'h', getClass: () => 'C', switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(req.tenant).toEqual({ siteId: 's1', userId: 'u1', role: 'Viewer' });
  });

  it('enforces capabilities against the matrix', async () => {
    const base = { authorization: 'Bearer t', 'x-site-id': 's1' };
    const viewer = wired({ headers: base, role: 'Viewer', capabilities: ['cameras.manage'] });
    const vctx = { getHandler: () => 'h', getClass: () => 'C', switchToHttp: () => ({ getRequest: () => viewer.req }) } as unknown as ExecutionContext;
    await forbidden(viewer.guard, vctx);

    const owner = wired({ headers: base, role: 'Owner', capabilities: ['cameras.manage'] });
    const octx = { getHandler: () => 'h', getClass: () => 'C', switchToHttp: () => ({ getRequest: () => owner.req }) } as unknown as ExecutionContext;
    await expect(owner.guard.canActivate(octx)).resolves.toBe(true);
  });

  it('skips site checks for NoSite routes', async () => {
    const { guard, req } = wired({ headers: { authorization: 'Bearer t' }, noSite: true });
    const ctx = { getHandler: () => 'h', getClass: () => 'C', switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });
});

describe('TenantService.deleteSite', () => {
  const svc = (db: unknown) => new TenantService(db as never);
  const baseDb = () => ({
    site: { findUnique: async () => ({ id: 's9' }), delete: async ({ where }: { where: { id: string } }) => where },
    camera: { count: async () => 0 },
    membership: { deleteMany: async () => ({ count: 1 }) },
  });

  it('refuses the default site', async () => {
    await expect(svc(baseDb()).deleteSite('00000000-0000-0000-0000-000000000001')).rejects.toMatchObject({ status: 400 });
  });

  it('refuses unknown sites', async () => {
    const db = baseDb();
    db.site.findUnique = async () => null as never;
    await expect(svc(db).deleteSite('s9')).rejects.toMatchObject({ status: 400 });
  });

  it('refuses sites that still own cameras', async () => {
    const db = baseDb();
    db.camera.count = async () => 2;
    await expect(svc(db).deleteSite('s9')).rejects.toMatchObject({ status: 409 });
  });

  it('cascades memberships and deletes empty sites', async () => {
    const seen: string[] = [];
    const db = baseDb();
    db.membership.deleteMany = (async ({ where }: { where: { siteId: string } }) => {
      seen.push(`members:${where.siteId}`);
      return { count: 1 };
    }) as never;
    db.site.delete = (async ({ where }: { where: { id: string } }) => {
      seen.push(`site:${where.id}`);
      return where;
    }) as never;
    await expect(svc(db).deleteSite('s9')).resolves.toEqual({ id: 's9', deleted: true });
    expect(seen).toEqual(['members:s9', 'site:s9']);
  });
});
