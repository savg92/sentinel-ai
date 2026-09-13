import type { SentinelEvent } from '../lib/socket';
import { formatDate } from '../lib/format';
import { useLocale } from './LocaleProvider';

export function EventTimeline({ events }: { events: SentinelEvent[] }) {
  const { tr, locale } = useLocale();
  if (events.length === 0) return <p>{tr('events.empty')}</p>;
  return (
    <ul>
      {events.map((e) => (
        <li key={e.eventId}>
          {tr('events.row', { object: e.objectType, camera: e.cameraId, score: e.threatScore, time: formatDate(locale, e.startTime) })}
        </li>
      ))}
    </ul>
  );
}
