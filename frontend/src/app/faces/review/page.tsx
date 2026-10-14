'use client';
import { useAssignFace, useFaceQueue, useRejectFace } from '../../../lib/queries/faces';
import { formatDate } from '../../../lib/format';
import { useLocale } from '../../../components/LocaleProvider';
import { Button } from '../../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../../components/ui/card';

const controlClass =
  'flex h-9 rounded-md border border-border bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';

// Unassigned face review queue for manual assign/reject (PRD US-05).
export default function ReviewPage() {
  const { data, isLoading } = useFaceQueue();
  const assignFace = useAssignFace();
  const rejectFace = useRejectFace();
  const { tr, locale } = useLocale();
  const queue = (data?.queue ?? []) as Array<{ id: string; similarity: number | null; createdAt: string }>;
  const profiles = (data?.profiles ?? []) as Array<{ id: string; name: string }>;

  async function assign(id: string, profileId: string) {
    if (!profileId) return;
    await assignFace.mutateAsync({ id, profileId }).catch(() => null);
  }

  async function reject(id: string) {
    await rejectFace.mutateAsync(id).catch(() => null);
  }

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
