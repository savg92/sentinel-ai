'use client';
import { useState } from 'react';
import { useSocket } from '../lib/socket';
import { EventTimeline } from '../components/EventTimeline';
import { HealthWidget } from '../components/HealthWidget';
import { LanguageSwitch, useLocale } from '../components/LocaleProvider';

// M0 dashboard: active cameras (via API), health metrics, realtime event log via WebSocket.
export default function Home() {
  const [token] = useState('');
  const { events, health } = useSocket(token);
  const { tr } = useLocale();
  return (
    <main>
      <LanguageSwitch />
      <h1>{tr('dashboard.title')}</h1>
      <section>
        <h2>{tr('dashboard.health')}</h2>
        <HealthWidget health={health} />
      </section>
      <section>
        <h2>{tr('dashboard.realtime')}</h2>
        <EventTimeline events={events} />
      </section>
      <nav>
        <a href="/cameras">{tr('nav.cameras')}</a> | <a href="/zones">{tr('nav.zones')}</a> | <a href="/rules">{tr('nav.rules')}</a> | <a href="/events">{tr('nav.events')}</a> | <a href="/faces">{tr('nav.faces')}</a> | <a href="/channels">{tr('nav.channels')}</a> | <a href="/login">{tr('nav.login')}</a>
      </nav>
    </main>
  );
}
