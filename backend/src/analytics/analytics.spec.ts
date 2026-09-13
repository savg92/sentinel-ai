import { trendByDay } from './analytics.module';

describe('trendByDay', () => {
  it('buckets events per UTC day with averaged threat', () => {
    const out = trendByDay([
      { startTime: new Date('2026-09-10T10:00:00Z'), threatScore: 80 },
      { startTime: new Date('2026-09-10T12:00:00Z'), threatScore: 60 },
      { startTime: new Date('2026-09-11T09:00:00Z'), threatScore: 50 },
    ]);
    expect(out).toEqual([
      { day: '2026-09-10', events: 2, avgThreat: 70 },
      { day: '2026-09-11', events: 1, avgThreat: 50 },
    ]);
  });

  it('returns an empty trend for no rows', () => {
    expect(trendByDay([])).toEqual([]);
  });
});
