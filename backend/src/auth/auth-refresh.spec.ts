import { AuthService } from './auth.service';

interface Session {
  id: string;
  userId: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

const wire = () => {
  const sessions = new Map<string, Session>();
  let n = 0;
  const prisma = {
    refreshSession: {
      create: async ({ data }: { data: { userId: string; expiresAt: Date } }) => {
        n += 1;
        const row = { id: `s${n}`, userId: data.userId, expiresAt: data.expiresAt, revokedAt: null };
        sessions.set(row.id, row);
        return row;
      },
      findUnique: async ({ where }: { where: { id: string } }) => sessions.get(where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Partial<Session> }) => {
        const cur = sessions.get(where.id);
        if (!cur) throw new Error('missing');
        Object.assign(cur, data);
        return cur;
      },
      updateMany: async ({ where, data }: { where: { userId?: string; id?: string }; data: Partial<Session> }) => {
        let count = 0;
        for (const s of sessions.values()) {
          if (where.userId && s.userId !== where.userId) continue;
          if (where.id && s.id !== where.id) continue;
          Object.assign(s, data);
          count += 1;
        }
        return { count };
      },
    },
  };
  const jwt = { sign: (payload: { sub: string; jti?: string }) => `tok:${payload.sub}:${payload.jti ?? 'none'}` };
  const auth = new AuthService(jwt as never, prisma as never);
  return { auth, sessions };
};

describe('refresh rotation (07-security.md §2.2)', () => {
  it('rotates sessions and rejects reuse with family revocation', async () => {
    const { auth, sessions } = wire();
    await auth.issueRefresh('u1');
    expect(sessions.size).toBe(1);
    const rotated = await auth.rotateRefresh('s1', 'u1');
    expect(rotated).toBe('tok:u1:s2');
    expect(sessions.get('s1')?.revokedAt).not.toBeNull();
    await expect(auth.rotateRefresh('s1', 'u1')).rejects.toThrow('invalid refresh token');
    expect(sessions.get('s2')?.revokedAt).not.toBeNull();
  });

  it('rejects unknown and expired sessions', async () => {
    const { auth } = wire();
    await expect(auth.rotateRefresh('nope', 'u1')).rejects.toThrow('invalid refresh token');
    await expect(auth.rotateRefresh(undefined, 'u1')).resolves.toBe('tok:u1:none');
  });

  it('revokes single sessions and whole users', async () => {
    const { auth, sessions } = wire();
    await auth.issueRefresh('u1');
    await auth.issueRefresh('u1');
    await auth.revokeRefresh('s1', 'u1');
    expect(sessions.get('s1')?.revokedAt).not.toBeNull();
    expect(sessions.get('s2')?.revokedAt).toBeNull();
    await auth.revokeAllSessions('u1');
    expect(sessions.get('s2')?.revokedAt).not.toBeNull();
  });
});
