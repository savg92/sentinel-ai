import { EventsService, rescoreBreakdown } from './events.service';

const svc = () => new EventsService(null);

describe('EventsService (degraded in-memory mode)', () => {
  it('ingests then lists with filters', async () => {
    const s = svc();
    await s.ingest({ eventId: 'e1', cameraId: 'c1', objectType: 'person', threatScore: 10, startTime: '2026-09-11T10:00:00Z', hasSnapshot: false });
    await s.ingest({ eventId: 'e2', cameraId: 'c2', objectType: 'car', threatScore: 90, startTime: '2026-09-11T11:00:00Z', hasSnapshot: true });
    expect((await s.list({})).length).toBe(2);
    expect((await s.list({ camera: 'c1' })).map((e) => e.eventId)).toEqual(['e1']);
    expect((await s.list({ threatScoreMin: 50 })).map((e) => e.eventId)).toEqual(['e2']);
  });

  it('updates threat scores with breakdown', async () => {
    const s = svc();
    await s.ingest({ eventId: 'e9', cameraId: 'c1', objectType: 'person', threatScore: 0, startTime: '2026-09-11T10:00:00Z', hasSnapshot: false });
    await s.updateThreat('e9', 75, { B_obj: 40, M_time: 1.5, M_zone: 1.0, M_behavior: 1.0, F_identity: 1.0 });
    const got = await s.get('e9');
    expect(got?.threatScore).toBe(75);
    expect(got?.threatScoreBreakdown?.M_time).toBe(1.5);
  });

  it('bookmarks survive as records', async () => {
    const s = svc();
    await s.ingest({ eventId: 'e5', cameraId: 'c1', objectType: 'person', threatScore: 5, startTime: '2026-09-11T10:00:00Z', hasSnapshot: false });
    expect(await s.bookmark('e5', 'keep')).toEqual({ eventId: 'e5', bookmarked: true, note: 'keep' });
  });

  it('rescores breakdowns by identity tier (mirrors ai-service factors)', async () => {
    const base = { B_obj: 40, M_time: 1.5, M_zone: 1, M_behavior: 1.4, F_identity: 1.0, raw: 84 };
    expect(rescoreBreakdown(base, 'family')).toEqual({ score: 8, breakdown: { ...base, F_identity: 0.1, raw: 8.4 } });
    expect(rescoreBreakdown(base, 'unknown').score).toBe(84);
    expect(rescoreBreakdown(base, 'visitor').score).toBe(34);
  });

  it('applies identity tiers to stored events', async () => {
    const s = svc();
    await s.ingest({ eventId: 'e9', cameraId: 'c1', objectType: 'person', threatScore: 84, threatScoreBreakdown: { B_obj: 40, M_time: 1.5, M_zone: 1, M_behavior: 1.4, F_identity: 1.0, raw: 84 }, startTime: '2026-09-11T10:00:00Z', hasSnapshot: false });
    const updated = await s.applyIdentityTier('e9', 'family');
    expect(updated?.threatScore).toBe(8);
    expect(updated?.threatScoreBreakdown?.F_identity).toBe(0.1);
  });
});
