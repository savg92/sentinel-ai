'use client';
import { useEffect, useState } from 'react';
import { Upload } from 'lucide-react';
import { api, getAccessToken } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { useLocale } from '../../../components/LocaleProvider';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../../components/ui/card';
import { Input } from '../../../components/ui/input';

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
    const site = (() => {
      try {
        return localStorage.getItem('sentinel-site') ?? '';
      } catch {
        return '';
      }
    })();
    const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000/api/v1'}/faces/profiles/${params.id}/enroll`, {
      method: 'POST',
      headers: { ...(getAccessToken() ? { Authorization: `Bearer ${getAccessToken()}` } : {}), ...(site ? { 'X-Site-ID': site } : {}) },
      body: form,
      credentials: 'include',
    });
    setMsg(res.ok ? tr('faces.enrolled') : tr('faces.enrollFailed', { status: res.status }));
    refresh().catch(() => null);
  }

  if (!history) return <p className="text-sm text-muted-foreground">{tr('faces.loading')}</p>;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-bold tracking-tight">{history.name} ({history.role})</h1>
        <Badge variant="secondary">{history.identityTier}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">{tr('faces.historyLine', { first: history.firstSeen ? formatDate(locale, history.firstSeen) : '—', last: history.lastSeen ? formatDate(locale, history.lastSeen) : '—', count: history.visitCount })}</p>
      <Card>
        <CardHeader>
          <CardTitle>{tr('faces.enrollTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={enroll} className="flex flex-wrap items-center gap-3">
            <Input type="file" accept="image/*" required className="max-w-xs" />
            <Button type="submit">
              <Upload /> {tr('faces.uploadEnroll')}
            </Button>
          </form>
          {msg && <p className="mt-3 text-sm text-muted-foreground">{msg}</p>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{tr('faces.recentTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="space-y-2 text-sm">
            {history.recent.map((r) => (
              <li key={r.id}>{formatDate(locale, r.createdAt)} — similarity {r.similarity?.toFixed(3) ?? '—'}</li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
