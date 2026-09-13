'use client';
import { useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { LanguageSwitch, useLocale } from '../../../components/LocaleProvider';

interface BehaviorEntry {
  behaviorType: string;
  dwellSeconds: number | null;
  crossingCount: number | null;
  at: string;
}
interface RuleMatch {
  ruleId: string;
  ruleName: string | null;
  matchedAt: string;
}
interface EventDetail {
  eventId: string;
  cameraId: string;
  objectType: string;
  threatScore: number;
  threatScoreBreakdown?: Record<string, number>;
  startTime: string;
  endTime?: string;
  hasSnapshot: boolean;
  behavior: BehaviorEntry[];
  ruleMatches: RuleMatch[];
}

export default function EventDetail({ params }: { params: { id: string } }) {
  const [evt, setEvt] = useState<EventDetail | null>(null);
  const [msg, setMsg] = useState('');
  const { tr, locale } = useLocale();

  useEffect(() => {
    api(`/events/${params.id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setEvt(d))
      .catch(() => setEvt(null));
  }, [params.id]);

  async function bookmark() {
    const res = await api(`/events/${params.id}/bookmark`, { method: 'POST', body: JSON.stringify({}) });
    setMsg(res.ok ? tr('events.bookmarked') : tr('events.bookmarkFailed', { status: res.status }));
  }

  if (evt === null) return <main><p>{tr('events.loading')}</p></main>;

  return (
    <main>
      <LanguageSwitch />
      <h1>{tr('events.detailTitle', { id: evt.eventId })}</h1>
      <p>{tr('events.row', { object: evt.objectType, camera: evt.cameraId, score: evt.threatScore, time: formatDate(locale, evt.startTime) })}</p>
      <h2>{tr('events.threatTitle')}</h2>
      <pre>{JSON.stringify(evt.threatScoreBreakdown ?? {}, null, 2)}</pre>
      <h2>{tr('events.behaviorTitle')}</h2>
      {evt.behavior.length === 0 ? (
        <p>{tr('events.behaviorEmpty')}</p>
      ) : (
        <ul>
          {evt.behavior.map((b, i) => (
            <li key={i}>{tr('events.behaviorRow', { type: b.behaviorType, dwell: b.dwellSeconds ?? 0, cross: b.crossingCount ?? 0, at: formatDate(locale, b.at) })}</li>
          ))}
        </ul>
      )}
      <h2>{tr('events.rulesTitle')}</h2>
      {evt.ruleMatches.length === 0 ? (
        <p>{tr('events.rulesEmpty')}</p>
      ) : (
        <ul>
          {evt.ruleMatches.map((m, i) => (
            <li key={i}>{m.ruleName ?? m.ruleId} ({formatDate(locale, m.matchedAt)})</li>
          ))}
        </ul>
      )}
      <button onClick={bookmark}>{tr('events.bookmark')}</button>
      {msg && <p>{msg}</p>}
    </main>
  );
}
