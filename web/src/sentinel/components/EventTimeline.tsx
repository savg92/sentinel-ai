import type { SentinelEvent } from '../lib/socket';
import { formatDate } from '../lib/format';
import { useLocale } from './LocaleProvider';
import { Badge } from './ui/badge';
import { Table, TableBody, TableCell, TableRow } from './ui/table';

function severity(score: number): 'destructive' | 'default' | 'secondary' {
  if (score >= 85) return 'destructive';
  if (score >= 70) return 'default';
  return 'secondary';
}

export function EventTimeline({ events }: { events: SentinelEvent[] }) {
  const { tr, locale } = useLocale();
  if (events.length === 0) return <p className="text-sm text-muted-foreground">{tr('events.empty')}</p>;
  return (
    <Table>
      <TableBody>
        {events.map((e) => (
          <TableRow key={e.eventId}>
            <TableCell className="font-medium">{e.objectType}</TableCell>
            <TableCell className="text-muted-foreground">{e.cameraId}</TableCell>
            <TableCell>
              <Badge variant={severity(e.threatScore)}>{e.threatScore}</Badge>
            </TableCell>
            <TableCell className="text-right text-muted-foreground">{formatDate(locale, e.startTime)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
