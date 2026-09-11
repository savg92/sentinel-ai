import type { SentinelEvent } from '../lib/socket';

export function EventTimeline({ events }: { events: SentinelEvent[] }) {
  if (events.length === 0) return <p>No events yet — waiting for Frigate detections.</p>;
  return (
    <ul>
      {events.map((e) => (
        <li key={e.eventId}>
          <strong>{e.objectType}</strong> @ {e.cameraId} — score {e.threatScore} ({e.startTime})
        </li>
      ))}
    </ul>
  );
}
