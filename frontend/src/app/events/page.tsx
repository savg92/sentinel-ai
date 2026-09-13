'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { EventTimeline } from '../../components/EventTimeline';
import { LanguageSwitch, useLocale } from '../../components/LocaleProvider';
import type { SentinelEvent } from '../../lib/socket';

export default function EventsPage() {
  const [events, setEvents] = useState<SentinelEvent[]>([]);
  const { tr } = useLocale();
  useEffect(() => {
    api('/events')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setEvents(Array.isArray(d) ? d : []))
      .catch(() => setEvents([]));
  }, []);
  return (
    <main>
      <LanguageSwitch />
      <h1>{tr('events.title')}</h1>
      <EventTimeline events={events} />
    </main>
  );
}
