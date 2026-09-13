'use client';
import { useEffect, useState } from 'react';
import { api, getAccessToken } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { LanguageSwitch, useLocale } from '../../../components/LocaleProvider';

interface Recognition {
  id: string;
  similarity: number | null;
  snapshotPath: string | null;
  createdAt: string;
}
interface History {
  id: string;
  name: string;
  role: string;
  identityTier: string;
  firstSeen: string | null;
  lastSeen: string | null;
  visitCount: number;
  recent: Recognition[];
}

export default function FaceDetail({ params }: { params: { id: string } }) {
  const [history, setHistory] = useState<History | null>(null);
  const [msg, setMsg] = useState('');
  const { tr, locale } = useLocale();

  async function refresh() {
    const res = await api(`/faces/profiles/${params.id}/history`);
    if (res.ok) setHistory((await res.json()) as History);
  }

  useEffect(() => {
    refresh().catch(() => setHistory(null));
  }, [params.id]);

  async function enroll(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = e.currentTarget.querySelector('input[type=file]') as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append('image', file);
    const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000/api/v1'}/faces/profiles/${params.id}/enroll`, {
      method: 'POST',
      headers: getAccessToken() ? { Authorization: `Bearer ${getAccessToken()}` } : {},
      body: form,
      credentials: 'include',
    });
    setMsg(res.ok ? tr('faces.enrolled') : tr('faces.enrollFailed', { status: res.status }));
    refresh().catch(() => null);
  }

  if (!history) return <main><p>{tr('faces.loading')}</p></main>;

  return (
    <main>
      <LanguageSwitch />
      <h1>{history.name} ({history.role})</h1>
      <p>{tr('faces.historyLine', { first: history.firstSeen ? formatDate(locale, history.firstSeen) : '—', last: history.lastSeen ? formatDate(locale, history.lastSeen) : '—', count: history.visitCount })}</p>
      <h2>{tr('faces.enrollTitle')}</h2>
      <form onSubmit={enroll}>
        <input type="file" accept="image/*" required />
        <button type="submit">{tr('faces.uploadEnroll')}</button>
      </form>
      {msg && <p>{msg}</p>}
      <h2>{tr('faces.recentTitle')}</h2>
      <ul>
        {history.recent.map((r) => (
          <li key={r.id}>{formatDate(locale, r.createdAt)} — similarity {r.similarity?.toFixed(3) ?? '—'}</li>
        ))}
      </ul>
    </main>
  );
}
