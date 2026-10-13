'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { EventTimeline } from '../../components/EventTimeline';
import { useLocale } from '../../components/LocaleProvider';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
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
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{tr('events.title')}</h1>
      <Card>
        <CardHeader>
          <CardTitle>{tr('events.title')}</CardTitle>
        </CardHeader>
        <CardContent>
          <EventTimeline events={events} />
        </CardContent>
      </Card>
    </div>
  );
}
