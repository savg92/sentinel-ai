'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import { LanguageSwitch, useLocale } from '../../components/LocaleProvider';

interface Summary {
  trend: Array<{ day: string; events: number; avgThreat: number }>;
  byCamera: Array<{ cameraId: string; name: string; events: number; avgThreat: number }>;
  zones: Array<{ zoneId: string; name: string; cameraId: string; rules: number; threatMultiplier: number }>;
  totals: { events: number; avgThreat: number };
}

export default function AnalyticsPage() {
  const [data, setData] = useState<Summary | null>(null);
  const { tr, locale } = useLocale();

  useEffect(() => {
    api('/analytics/summary')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setData(d as Summary | null))
      .catch(() => setData(null));
  }, []);

  return (
    <main>
      <LanguageSwitch />
      <h1>{tr('analytics.title')}</h1>
      {!data ? (
        <p>{tr('analytics.empty')}</p>
      ) : (
        <>
          <p>{tr('analytics.totals', { events: formatNumber(locale, data.totals.events), avg: data.totals.avgThreat })}</p>
          <h2>{tr('analytics.trendTitle')}</h2>
          <ul>
            {data.trend.map((t) => (
              <li key={t.day}>{tr('analytics.trendRow', { day: formatDate(locale, t.day), events: formatNumber(locale, t.events), avg: t.avgThreat })}</li>
            ))}
          </ul>
          <h2>{tr('analytics.byCameraTitle')}</h2>
          <ul>
            {data.byCamera.map((c) => (
              <li key={c.cameraId}>{tr('analytics.byCameraRow', { name: c.name, events: formatNumber(locale, c.events), avg: c.avgThreat })}</li>
            ))}
          </ul>
          <h2>{tr('analytics.zonesTitle')}</h2>
          <ul>
            {data.zones.map((z) => (
              <li key={z.zoneId}>{tr('analytics.zoneRow', { name: z.name, rules: z.rules, mult: z.threatMultiplier })}</li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
