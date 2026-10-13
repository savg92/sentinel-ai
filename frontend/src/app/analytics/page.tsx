'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import { useLocale } from '../../components/LocaleProvider';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';

interface Summary {
  trend: Array<{ day: string; events: number; avgThreat: number }>;
  byCamera: Array<{ cameraId: string; name: string; events: number; avgThreat: number }>;
  zones: Array<{ zoneId: string; name: string; cameraId: string; rules: number; threatMultiplier: number }>;
  totals: { events: number; avgThreat: number };
}

export default function AnalyticsPage() {
  const [data, setData] = useState<Summary | null>(null);
  const { tr, locale } = useLocale();

  useEffect(() => {
    api('/analytics/summary')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setData(d as Summary | null))
      .catch(() => setData(null));
  }, []);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{tr('analytics.title')}</h1>
      {!data ? (
        <p className="text-sm text-muted-foreground">{tr('analytics.empty')}</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{tr('analytics.totals', { events: formatNumber(locale, data.totals.events), avg: data.totals.avgThreat })}</p>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>{tr('analytics.trendTitle')}</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableBody>
                    {data.trend.map((t) => (
                      <TableRow key={t.day}>
                        <TableCell>{tr('analytics.trendRow', { day: formatDate(locale, t.day), events: formatNumber(locale, t.events), avg: t.avgThreat })}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>{tr('analytics.byCameraTitle')}</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableBody>
                    {data.byCamera.map((c) => (
                      <TableRow key={c.cameraId}>
                        <TableCell>{tr('analytics.byCameraRow', { name: c.name, events: formatNumber(locale, c.events), avg: c.avgThreat })}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
          <Card>
            <CardHeader>
              <CardTitle>{tr('analytics.zonesTitle')}</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Zone</TableHead>
                    <TableHead>Rules</TableHead>
                    <TableHead>×</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.zones.map((z) => (
                    <TableRow key={z.zoneId}>
                      <TableCell className="font-medium">{z.name}</TableCell>
                      <TableCell>{z.rules}</TableCell>
                      <TableCell>{z.threatMultiplier}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
