'use client';
import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useLocale } from '../../components/LocaleProvider';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';

interface Entry {
  action: string;
  targetType?: string;
  userId?: string;
  at: string;
}

export default function AuditPage() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [user, setUser] = useState('');
  const [action, setAction] = useState('');
  const [verdict, setVerdict] = useState('');
  const { tr, locale } = useLocale();

  async function query() {
    const q = new URLSearchParams();
    if (user) q.set('user', user);
    if (action) q.set('action', action);
    const res = await api(`/audit-log?${q.toString()}`);
    if (res.ok) setEntries((await res.json()) as Entry[]);
  }

  async function verify() {
    const res = await api('/audit-log/verify');
    if (!res.ok) {
      setVerdict(await errorMessage(tr, res));
      return;
    }
    const body = (await res.json()) as { ok: boolean; checked: number; brokenAt?: string };
    setVerdict(body.ok ? tr('audit.verifyOk', { n: body.checked }) : tr('audit.verifyBad', { id: body.brokenAt ?? '?', n: body.checked }));
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">{tr('audit.title')}</h1>
        <Button variant="secondary" onClick={() => verify().catch(() => setVerdict('failed'))}>
          <ShieldCheck /> {tr('audit.verify')}
        </Button>
      </div>
      {verdict && <p className="text-sm text-muted-foreground">{verdict}</p>}
      <Card>
        <CardContent className="pt-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              query().catch(() => setEntries([]));
            }}
            className="mb-4 flex flex-wrap items-end gap-3"
          >
            <div className="space-y-2">
              <Label htmlFor="audit-user">user</Label>
              <Input id="audit-user" placeholder={tr('audit.userPh')} value={user} onChange={(e) => setUser(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="audit-action">action</Label>
              <Input id="audit-action" placeholder={tr('audit.actionPh')} value={action} onChange={(e) => setAction(e.target.value)} />
            </div>
            <Button type="submit">{tr('audit.apply')}</Button>
          </form>
          {entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr('audit.empty')}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Target</TableHead>
                  <TableHead>User</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.map((e, i) => (
                  <TableRow key={i}>
                    <TableCell>{formatDate(locale, e.at)}</TableCell>
                    <TableCell className="font-mono">{e.action}</TableCell>
                    <TableCell>{e.targetType ?? '—'}</TableCell>
                    <TableCell className="font-mono">{e.userId ? e.userId.slice(0, 8) : '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
