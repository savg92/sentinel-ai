'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { apiJson } from '../../../lib/api-client';
import { qk } from '../../../lib/query-keys';
import { getAccessToken } from '../../../lib/api';
import { FaceThumb } from '../../../components/FaceThumb';
import { formatDate } from '../../../lib/format';
import { useLocale } from '../../../components/LocaleProvider';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../../components/ui/card';
import { Input } from '../../../components/ui/input';

interface Recognition {
  id: string;
  similarity: number | null;
  hasPhoto?: boolean;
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
  const { data: history } = useQuery({
    queryKey: qk.faceHistory(params.id),
    queryFn: () => apiJson<History>(`/faces/profiles/${params.id}/history`),
    enabled: !!params.id,
  });
  const qc = useQueryClient();
  const [msg, setMsg] = useState('');
  const { tr, locale } = useLocale();
  const enroll = useMutation({
    mutationFn: async (file: File) => {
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
      if (!res.ok) throw new Error(`failed (${res.status})`);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.faceHistory(params.id) }),
  });

  async function onEnroll(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = e.currentTarget.querySelector('input[type=file]') as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      await enroll.mutateAsync(file);
      setMsg(tr('faces.enrolled'));
    } catch (err) {
      setMsg(err instanceof Error ? err.message : tr('faces.enrollFailed', { status: 0 }));
    }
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
          <form onSubmit={onEnroll} className="flex flex-wrap items-center gap-3">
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
          {history.recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr('faces.noRecent')}</p>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {history.recent.map((r) => (
                <li key={r.id} className="space-y-1">
                  <FaceThumb recognitionId={r.id} alt={tr('faces.photoAlt')} className="aspect-square h-auto w-full" />
                  <p className="text-xs text-muted-foreground">{formatDate(locale, r.createdAt)}</p>
                  <p className="text-xs text-muted-foreground">{tr('faces.bestSimilarity', { value: r.similarity?.toFixed(3) ?? '—' })}</p>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
