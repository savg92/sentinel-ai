export interface RuleLike {
  id: string;
  cameraId: string | null;
  zoneId: string | null;
  objectType: string;
  timeStart: string | null; // 'HH:MM:SS' or null = no restriction
  timeEnd: string | null;
  minThreatScore: number;
  enabled: boolean;
}

export interface EvalEvent {
  objectType: string;
  cameraId: string;
  /** Our zone ids the event falls in (resolved from Frigate zone names by the worker). */
  zoneIds: string[];
  /** Hour of day 0-23 in local time. */
  hour: number;
}

const toMinutes = (t: string): number => {
  const [h = '0', m = '0'] = t.split(':');
  return Number(h) * 60 + Number(m);
};

function inWindow(rule: RuleLike, hour: number): boolean {
  if (!rule.timeStart || !rule.timeEnd) return true;
  const now = hour * 60;
  const start = toMinutes(rule.timeStart);
  const end = toMinutes(rule.timeEnd);
  if (start === end) return true;
  // Overnight windows (e.g. 22:00–06:00) wrap past midnight.
  return start < end ? now >= start && now < end : now >= start || now < end;
}

/** FR-RES-03: pure rule matcher — object type + camera + zone + time window + score floor. */
export function ruleMatches(rule: RuleLike, evt: EvalEvent, score: number): boolean {
  if (!rule.enabled) return false;
  if (rule.objectType !== '*' && rule.objectType !== evt.objectType) return false;
  if (rule.cameraId && rule.cameraId !== evt.cameraId) return false;
  if (rule.zoneId && !evt.zoneIds.includes(rule.zoneId)) return false;
  if (!inWindow(rule, evt.hour)) return false;
  if (score < rule.minThreatScore) return false;
  return true;
}
