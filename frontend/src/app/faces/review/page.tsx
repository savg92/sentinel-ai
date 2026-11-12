'use client';
import { useState } from 'react';
import { useAssignFace, useFaceQueue, usePromoteFace, useRejectFace } from '../../../lib/queries/faces';
import { FaceThumb } from '../../../components/FaceThumb';
import { formatDate } from '../../../lib/format';
import { useLocale } from '../../../components/LocaleProvider';
import { Button } from '../../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../../components/ui/card';
import { Input } from '../../../components/ui/input';

const controlClass =
  'flex h-9 rounded-md border border-border bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';
const ROLES = ['family', 'friend', 'service', 'visitor', 'unknown'];

interface QueueRow {
  id: string;
  similarity: number | null;
  createdAt: string;
  hasPhoto?: boolean;
}

function ReviewRow({ row, profiles }: { row: QueueRow; profiles: Array<{ id: string; name: string }> }) {
  const { tr, locale } = useLocale();
  const assignFace = useAssignFace();
  const rejectFace = useRejectFace();
  const promoteFace = usePromoteFace();
  const [name, setName] = useState('');
  const [role, setRole] = useState('visitor');
  const [msg, setMsg] = useState('');

  async function assign(profileId: string) {
    if (!profileId) return;
    await assignFace.mutateAsync({ id: row.id, profileId }).catch(() => null);
  }

  async function promote() {
    if (!name.trim()) return;
    try {
      await promoteFace.mutateAsync({ id: row.id, name: name.trim(), role });
      setName('');
      setMsg(tr('faces.addedFromPhoto'));
    } catch (err) {
      setMsg(err instanceof Error ? err.message : tr('faces.promoteFailed'));
    }
  }

  return (
    <li className="flex flex-wrap items-start gap-3 py-3 text-sm">
      <FaceThumb recognitionId={row.id} alt={tr('faces.photoAlt')} />
      <div className="min-w-48 flex-1 space-y-2">
        <p className="text-muted-foreground">
          {formatDate(locale, row.createdAt)} — {tr('faces.bestSimilarity', { value: row.similarity?.toFixed(3) ?? '—' })}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <select defaultValue="" onChange={(e) => void assign(e.target.value)} className={controlClass} aria-label={tr('faces.assignTo')}>
            <option value="">{tr('faces.assignTo')}</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <Button variant="destructive" size="sm" onClick={() => void rejectFace.mutateAsync(row.id).catch(() => null)}>
            {tr('faces.reject')}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('faces.newNamePh')} className="h-9 w-44" aria-label={tr('faces.newNamePh')} />
          <select value={role} onChange={(e) => setRole(e.target.value)} className={controlClass} aria-label={tr('faces.role')}>
            {ROLES.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
          <Button size="sm" onClick={() => void promote()} disabled={!name.trim() || promoteFace.isPending}>
            {tr('faces.addPerson')}
          </Button>
        </div>
        {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
      </div>
    </li>
  );
}

// Unassigned face review queue for manual assign/reject (PRD US-05). Each row
// now shows the cropped face and can be promoted straight into a new profile.
export default function ReviewPage() {
  const { data, isLoading } = useFaceQueue();
  const { tr } = useLocale();
  const queue = (data?.queue ?? []) as QueueRow[];
  const profiles = (data?.profiles ?? []) as Array<{ id: string; name: string }>;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{tr('faces.reviewTitle')}</h1>
      <Card>
        <CardHeader>
          <CardTitle>{tr('faces.reviewTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <p className="text-sm text-muted-foreground">{tr('faces.loading')}</p>
          ) : queue.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr('faces.reviewEmpty')}</p>
          ) : (
            <ul className="divide-y divide-border">
              {queue.map((r) => (
                <ReviewRow key={r.id} row={r} profiles={profiles} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
