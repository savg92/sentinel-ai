'use client';
import { useState } from 'react';
import { Bookmark } from 'lucide-react';
import { useBookmarkEvent, useEvent } from '../../../lib/queries/events';
import { formatDate } from '../../../lib/format';
import { useLocale } from '../../../components/LocaleProvider';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../../components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../../components/ui/table';

function severity(score: number): 'destructive' | 'default' | 'secondary' {
  if (score >= 85) return 'destructive';
  if (score >= 70) return 'default';
  return 'secondary';
}

export default function EventDetail({ params }: { params: { id: string } }) {
  const { data: evt, isLoading } = useEvent(params.id);
  const bookmarkEvent = useBookmarkEvent(params.id);
  const [msg, setMsg] = useState('');
  const { tr, locale } = useLocale();

  async function bookmark() {
    try {
      await bookmarkEvent.mutateAsync();
      setMsg(tr('events.bookmarked'));
    } catch {
      setMsg(tr('events.bookmarkFailed', { status: 0 }));
    }
  }

  if (isLoading || evt === undefined) return <p className="text-sm text-muted-foreground">{tr('events.loading')}</p>;
  if (evt === null) return <p className="text-sm text-muted-foreground">{tr('events.empty')}</p>;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">{tr('events.detailTitle', { id: evt.eventId })}</h1>
        <Badge variant={severity(evt.threatScore)}>{evt.threatScore}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        {tr('events.row', { object: evt.objectType, camera: evt.cameraId, score: evt.threatScore, time: formatDate(locale, evt.startTime) })}
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{tr('events.threatTitle')}</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Factor</TableHead>
                  <TableHead>Value</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {Object.entries(evt.threatScoreBreakdown ?? {}).map(([k, v]) => (
                  <TableRow key={k}>
                    <TableCell className="font-mono">{k}</TableCell>
                    <TableCell>{v}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{tr('events.behaviorTitle')}</CardTitle>
          </CardHeader>
          <CardContent>
            {evt.behavior.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr('events.behaviorEmpty')}</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {evt.behavior.map((b, i) => (
                  <li key={i}>{tr('events.behaviorRow', { type: b.behaviorType, dwell: b.dwellSeconds ?? 0, cross: b.crossingCount ?? 0, at: formatDate(locale, b.at) })}</li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{tr('events.rulesTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          {evt.ruleMatches.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr('events.rulesEmpty')}</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {evt.ruleMatches.map((m, i) => (
                <li key={i}>
                  {m.ruleName ?? m.ruleId} ({formatDate(locale, m.matchedAt)})
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <div className="flex items-center gap-3">
        <Button onClick={bookmark}>
          <Bookmark /> {tr('events.bookmark')}
        </Button>
        {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
      </div>
    </div>
  );
}
