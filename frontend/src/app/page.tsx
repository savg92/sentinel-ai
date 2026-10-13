'use client';
import { useEffect, useState } from 'react';
import { useSocket } from '../lib/socket';
import { EventTimeline } from '../components/EventTimeline';
import { HealthWidget } from '../components/HealthWidget';
import { LanguageSwitch, useLocale } from '../components/LocaleProvider';

// M0 dashboard: active cameras (via API), health metrics, realtime event log via WebSocket.
export default function Home() {
  const [token] = useState('');
  const [siteId, setSiteId] = useState('');
  const { events, health } = useSocket(token, siteId || undefined);
  const { tr } = useLocale();
  useEffect(() => {
    try {
      setSiteId(localStorage.getItem('sentinel-site') ?? '');
    } catch {
      /* private mode */
    }
  }, []);
  const changeSite = (v: string) => {
    setSiteId(v);
    try {
      if (v) localStorage.setItem('sentinel-site', v);
      else localStorage.removeItem('sentinel-site');
    } catch {
      /* private mode */
    }
  };
  return (
    <main>
      <LanguageSwitch />
      <label>
        {tr('site.label')}{' '}
        <input placeholder={tr('site.placeholder')} value={siteId} onChange={(e) => changeSite(e.target.value)} style={{ width: 300 }} />
      </label>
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
        <a href="/cameras">{tr('nav.cameras')}</a> | <a href="/zones">{tr('nav.zones')}</a> | <a href="/rules">{tr('nav.rules')}</a> | <a href="/events">{tr('nav.events')}</a> | <a href="/faces">{tr('nav.faces')}</a> | <a href="/channels">{tr('nav.channels')}</a> | <a href="/analytics">{tr('nav.analytics')}</a> | <a href="/users">{tr('nav.users')}</a> | <a href="/audit">{tr('nav.audit')}</a> | <a href="/mfa">{tr('nav.mfa')}</a> | <a href="/login">{tr('nav.login')}</a>
      </nav>
    </main>
  );
}
