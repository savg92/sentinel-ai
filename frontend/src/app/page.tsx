'use client';
import { useEffect, useState } from 'react';
import { Activity, Camera, ShieldAlert } from 'lucide-react';
import { getAccessToken } from '../lib/api';
import { useSocket } from '../lib/socket';
import { EventTimeline } from '../components/EventTimeline';
import { HealthWidget } from '../components/HealthWidget';
import { useLocale } from '../components/LocaleProvider';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';

// M0 dashboard: active cameras (via API), health metrics, realtime event log via WebSocket.
export default function Home() {
  const [token, setToken] = useState('');
  const { events, health } = useSocket(token);
  const { tr } = useLocale();

  useEffect(() => {
    setToken(getAccessToken());
  }, []);

  const latest = events[0];
  const critical = events.filter((e) => e.threatScore >= 85).length;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{tr('dashboard.title')}</h1>
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{tr('dashboard.health')}</CardTitle>
            <Activity className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <HealthWidget health={health} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{tr('dashboard.realtime')}</CardTitle>
            <Camera className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{events.length}</div>
            <p className="text-xs text-muted-foreground">{latest ? `${latest.objectType} @ ${latest.cameraId}` : tr('events.empty')}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{tr('events.threatTitle')}</CardTitle>
            <ShieldAlert className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{critical}</div>
            <p className="text-xs text-muted-foreground">≥ 85</p>
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{tr('dashboard.realtime')}</CardTitle>
        </CardHeader>
        <CardContent>
          <EventTimeline events={events} />
        </CardContent>
      </Card>
    </div>
  );
}
