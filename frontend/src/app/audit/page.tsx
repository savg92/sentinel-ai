'use client';
import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useAuditLog, useAuditVerify } from '../../lib/queries/misc';
import { formatDate } from '../../lib/format';
import { useLocale } from '../../components/LocaleProvider';
import { Button } from '../../components/ui/button';
import { Card, CardContent } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';

export default function AuditPage() {
  const [user, setUser] = useState('');
  const [action, setAction] = useState('');
  const [filters, setFilters] = useState({ user: '', action: '' });
  const [verdict, setVerdict] = useState('');
  const { tr, locale } = useLocale();
  const { data: entries = [] } = useAuditLog(filters.user, filters.action, !!(filters.user || filters.action));
  const verify = useAuditVerify();

  async function query() {
    setFilters({ user, action });
  }

  async function runVerify() {
    try {
      const body = await verify.mutateAsync();
      setVerdict(body.ok ? tr('audit.verifyOk', { n: body.checked }) : tr('audit.verifyBad', { id: body.brokenAt ?? '?', n: body.checked }));
    } catch (err) {
      setVerdict(err instanceof Error ? err.message : 'failed');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">{tr('audit.title')}</h1>
        <Button variant="secondary" onClick={() => runVerify().catch(() => setVerdict('failed'))}>
          <ShieldCheck /> {tr('audit.verify')}
        </Button>
      </div>
      {verdict && <p className="text-sm text-muted-foreground">{verdict}</p>}
      <Card>
        <CardContent className="pt-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              query().catch(() => null);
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
