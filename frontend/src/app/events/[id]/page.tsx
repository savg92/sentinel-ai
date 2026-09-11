'use client';
import { useEffect, useState } from 'react';
import { api } from '../../../lib/api';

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

  useEffect(() => {
    api(`/events/${params.id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setEvt(d))
      .catch(() => setEvt(null));
  }, [params.id]);

  async function bookmark() {
    const res = await api(`/events/${params.id}/bookmark`, { method: 'POST', body: JSON.stringify({}) });
    setMsg(res.ok ? 'Bookmarked — exempt from retention pruning.' : `Bookmark failed (${res.status}).`);
  }

  if (evt === null) return <main><p>Loading event…</p></main>;

  return (
    <main>
      <h1>Event {evt.eventId}</h1>
      <p>{evt.objectType} @ {evt.cameraId} — score {evt.threatScore} ({evt.startTime})</p>
      <h2>Threat breakdown</h2>
      <pre>{JSON.stringify(evt.threatScoreBreakdown ?? {}, null, 2)}</pre>
      <h2>Behavior</h2>
      {evt.behavior.length === 0 ? (
        <p>No behavior analysis yet.</p>
      ) : (
        <ul>
          {evt.behavior.map((b, i) => (
            <li key={i}>{b.behaviorType} — dwell {b.dwellSeconds}s, {b.crossingCount} crossings ({b.at})</li>
          ))}
        </ul>
      )}
      <h2>Rule matches</h2>
      {evt.ruleMatches.length === 0 ? (
        <p>No rules matched.</p>
      ) : (
        <ul>
          {evt.ruleMatches.map((m, i) => (
            <li key={i}>{m.ruleName ?? m.ruleId} ({m.matchedAt})</li>
          ))}
        </ul>
      )}
      <button onClick={bookmark}>Bookmark recording</button>
      {msg && <p>{msg}</p>}
    </main>
  );
}
