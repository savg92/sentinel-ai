'use client';
import { useAnalyticsSummary } from '../../lib/queries/misc';
import { formatDate, formatNumber } from '../../lib/format';
import { useLocale } from '../../components/LocaleProvider';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';

export default function AnalyticsPage() {
  const { data, isLoading } = useAnalyticsSummary();
  const { tr, locale } = useLocale();

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{tr('analytics.title')}</h1>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">{tr('events.loading')}</p>
      ) : !data ? (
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
