'use client';
import { useState } from 'react';
import { useSocket } from '../lib/socket';
import { EventTimeline } from '../components/EventTimeline';
import { HealthWidget } from '../components/HealthWidget';

// M0 dashboard: active cameras (via API), health metrics, realtime event log via WebSocket.
export default function Home() {
  const [token] = useState('');
  const { events, health } = useSocket(token);
  return (
    <main>
      <h1>Sentinel AI — Dashboard (M0)</h1>
      <section>
        <h2>Health</h2>
        <HealthWidget health={health} />
      </section>
      <section>
        <h2>Realtime events</h2>
        <EventTimeline events={events} />
      </section>
      <nav>
        <a href="/cameras">Cameras</a> | <a href="/zones">Zones</a> | <a href="/rules">Rules</a> | <a href="/events">Events</a> | <a href="/faces">Faces</a> | <a href="/channels">Channels</a> | <a href="/login">Login</a>
      </nav>
    </main>
  );
}
