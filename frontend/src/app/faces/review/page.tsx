'use client';
import { useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { useLocale } from '../../../components/LocaleProvider';
import { Button } from '../../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../../components/ui/card';

interface Unassigned {
  id: string;
  similarity: number | null;
  createdAt: string;
}
interface Profile {
  id: string;
  name: string;
}

const controlClass =
  'flex h-9 rounded-md border border-border bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';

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
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{tr('faces.reviewTitle')}</h1>
      <Card>
        <CardHeader>
          <CardTitle>{tr('faces.reviewTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          {queue.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr('faces.reviewEmpty')}</p>
          ) : (
            <ul className="divide-y divide-border">
              {queue.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                  <span>
                    {formatDate(locale, r.createdAt)} — best similarity {r.similarity?.toFixed(3) ?? '—'}
                  </span>
                  <select defaultValue="" onChange={(e) => assign(r.id, e.target.value)} className={controlClass}>
                    <option value="">{tr('faces.assignTo')}</option>
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                  <Button variant="destructive" size="sm" onClick={() => reject(r.id)}>{tr('faces.reject')}</Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
