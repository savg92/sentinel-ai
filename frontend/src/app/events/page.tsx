'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { EventTimeline } from '../../components/EventTimeline';
import type { SentinelEvent } from '../../lib/socket';

export default function EventsPage() {
  const [events, setEvents] = useState<SentinelEvent[]>([]);
  useEffect(() => {
    api('/events')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setEvents(Array.isArray(d) ? d : []))
      .catch(() => setEvents([]));
  }, []);
  return (
    <main>
      <h1>Events</h1>
      <EventTimeline events={events} />
    </main>
  );
}
