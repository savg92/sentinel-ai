import { ruleMatches, type EvalEvent, type RuleLike } from './rule-eval';

const base: RuleLike = {
  id: 'r1',
  cameraId: null,
  zoneId: null,
  objectType: 'person',
  timeStart: null,
  timeEnd: null,
  minThreatScore: 0,
  enabled: true,
};

const evt: EvalEvent = { objectType: 'person', cameraId: 'c1', zoneIds: ['z1'], hour: 14 };

describe('ruleMatches (FR-RES-03)', () => {
  it('matches a plain person rule', () => {
    expect(ruleMatches(base, evt, 50)).toBe(true);
  });

  it('rejects when disabled', () => {
    expect(ruleMatches({ ...base, enabled: false }, evt, 50)).toBe(false);
  });

  it('rejects wrong object type unless wildcard', () => {
    expect(ruleMatches(base, { ...evt, objectType: 'car' }, 50)).toBe(false);
    expect(ruleMatches({ ...base, objectType: '*' }, { ...evt, objectType: 'car' }, 50)).toBe(true);
  });

  it('scopes by camera and zone', () => {
    expect(ruleMatches({ ...base, cameraId: 'c2' }, evt, 50)).toBe(false);
    expect(ruleMatches({ ...base, zoneId: 'z9' }, evt, 50)).toBe(false);
    expect(ruleMatches({ ...base, zoneId: 'z1' }, evt, 50)).toBe(true);
  });

  it('enforces the score floor', () => {
    expect(ruleMatches({ ...base, minThreatScore: 70 }, evt, 69)).toBe(false);
    expect(ruleMatches({ ...base, minThreatScore: 70 }, evt, 70)).toBe(true);
  });

  it('honors day windows', () => {
    const day = { ...base, timeStart: '09:00:00', timeEnd: '17:00:00' };
    expect(ruleMatches(day, { ...evt, hour: 12 }, 50)).toBe(true);
    expect(ruleMatches(day, { ...evt, hour: 20 }, 50)).toBe(false);
  });

  it('wraps overnight windows past midnight', () => {
    const night = { ...base, timeStart: '22:00:00', timeEnd: '06:00:00' };
    expect(ruleMatches(night, { ...evt, hour: 23 }, 50)).toBe(true);
    expect(ruleMatches(night, { ...evt, hour: 3 }, 50)).toBe(true);
    expect(ruleMatches(night, { ...evt, hour: 12 }, 50)).toBe(false);
  });
});
