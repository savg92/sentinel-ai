'use client';
import { useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { LanguageSwitch, useLocale } from '../../../components/LocaleProvider';

interface Unassigned {
  id: string;
  similarity: number | null;
  createdAt: string;
}
interface Profile {
  id: string;
  name: string;
}

// Unassigned face review queue for manual assign/reject (PRD US-05).
export default function ReviewPage() {
  const [queue, setQueue] = useState<Unassigned[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const { tr, locale } = useLocale();

  useEffect(() => {
    api('/faces/unassigned')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setQueue(Array.isArray(d) ? d : []))
      .catch(() => setQueue([]));
    api('/faces/profiles')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setProfiles(Array.isArray(d) ? d : []))
      .catch(() => setProfiles([]));
  }, []);

  async function assign(id: string, profileId: string) {
    if (!profileId) return;
    const res = await api(`/faces/recognitions/${id}/assign`, { method: 'POST', body: JSON.stringify({ profileId }) });
    if (res.ok) setQueue((q) => q.filter((r) => r.id !== id));
  }

  async function reject(id: string) {
    const res = await api(`/faces/recognitions/${id}/reject`, { method: 'POST' });
    if (res.ok) setQueue((q) => q.filter((r) => r.id !== id));
  }

  return (
    <main>
      <LanguageSwitch />
      <h1>{tr('faces.reviewTitle')}</h1>
      {queue.length === 0 && <p>{tr('faces.reviewEmpty')}</p>}
      <ul>
        {queue.map((r) => (
          <li key={r.id}>
            {formatDate(locale, r.createdAt)} — best similarity {r.similarity?.toFixed(3) ?? '—'}{' '}
            <select defaultValue="" onChange={(e) => assign(r.id, e.target.value)}>
              <option value="">{tr('faces.assignTo')}</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>{' '}
            <button onClick={() => reject(r.id)}>{tr('faces.reject')}</button>
          </li>
        ))}
      </ul>
    </main>
  );
}
