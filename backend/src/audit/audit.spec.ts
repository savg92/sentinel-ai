import { AuditService, chainHash } from './audit.module';

describe('audit hash chain (07-security.md §5)', () => {
  it('links entries and detects tampering', () => {
    const h0 = chainHash(null, { at: '2026-01-01T00:00:00.000Z', action: 'a' });
    const h1 = chainHash(h0, { at: '2026-01-01T00:00:01.000Z', action: 'b', userId: 'u' });
    expect(h0).toHaveLength(64);
    expect(h1).not.toBe(h0);
    expect(chainHash(h0, { at: '2026-01-01T00:00:01.000Z', action: 'b', userId: 'u' })).toBe(h1);
  });

  it('persists chained rows in order and verifies them', async () => {
    const rows: Array<{ id: string; action: string; targetType: string | null; userId: string | null; siteId: string | null; prevHash: string | null; entryHash: string | null; createdAt: Date }> = [];
    let n = 0;
    const prisma = {
      auditEntry: {
        findFirst: async () => (rows.length > 0 ? { entryHash: rows[rows.length - 1].entryHash } : null),
        create: async ({ data }: { data: Record<string, unknown> }) => {
          n += 1;
          const row = { id: `a${n}`, ...(data as object) } as (typeof rows)[number];
          rows.push(row);
          return row;
        },
        findMany: async () => [...rows],
      },
    };
    const audit = new AuditService(prisma as never);
    audit.record('login.success', 'user', 'u1', 's1');
    audit.record('camera.create', 'camera', 'u1', 's1');
    await audit.drain();
    expect(rows).toHaveLength(2);
    expect(rows[1].prevHash).toBe(rows[0].entryHash);
    expect(await audit.verifyChain()).toEqual({ ok: true, checked: 2 });
    rows[0].action = 'tampered';
    expect(await audit.verifyChain()).toEqual({ ok: false, checked: 0, brokenAt: 'a1' });
  });
});
