import { AuthService } from './auth.service';

type Setting = { key: string; value: string } | null;

function service(setting: Setting, role: string | null = 'admin', fail = false) {
  const prisma = {
    setting: {
      findUnique: async () => {
        if (fail) throw new Error('db down');
        return setting;
      },
      upsert: async ({ create }: { create: Setting }) => create,
    },
    user: {
      findUnique: async () => (role === null ? null : { role }),
    },
  };
  return new AuthService({} as never, prisma as never);
}

describe('MFA policy (Settings → System → Authentication)', () => {
  const original = process.env.MFA_ENFORCE;

  afterEach(() => {
    if (original === undefined) delete process.env.MFA_ENFORCE;
    else process.env.MFA_ENFORCE = original;
  });

  it('lets the stored setting win over the env fallback', async () => {
    process.env.MFA_ENFORCE = 'true';
    await expect(service({ key: 'mfa.enforce', value: 'false' }).mfaEnforced()).resolves.toBe(false);
  });

  it('falls back to MFA_ENFORCE when no setting is stored', async () => {
    process.env.MFA_ENFORCE = 'false';
    await expect(service(null).mfaEnforced()).resolves.toBe(false);
    process.env.MFA_ENFORCE = 'true';
    await expect(service(null).mfaEnforced()).resolves.toBe(true);
  });

  it('uses the env fallback when the settings table is unavailable', async () => {
    process.env.MFA_ENFORCE = 'false';
    await expect(service(null, 'admin', true).mfaEnforced()).resolves.toBe(false);
  });

  it('persists the toggle', async () => {
    await expect(service(null).setMfaEnforced(false)).resolves.toBe(false);
    await expect(service(null).setMfaEnforced(true)).resolves.toBe(true);
  });

  it('recognizes admins only', async () => {
    await expect(service(null, 'admin').isAdmin('u1')).resolves.toBe(true);
    await expect(service(null, 'viewer').isAdmin('u1')).resolves.toBe(false);
    await expect(service(null, null).isAdmin('u1')).resolves.toBe(false);
  });
});
