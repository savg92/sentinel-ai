'use client';
import { useEffect, useState } from 'react';
import { io, type Socket } from 'socket.io-client';

export interface SentinelEvent {
  eventId: string;
  cameraId: string;
  objectType: string;
  threatScore: number;
  startTime: string;
  hasSnapshot: boolean;
}

// Token + site passed in handshake `auth` — never in the query string (07-security.md §2.2).
// The gateway drops connections without a valid site membership (06-api-spec §1.0).
export function useSocket(token: string, siteId?: string) {
  const [events, setEvents] = useState<SentinelEvent[]>([]);
  const [health, setHealth] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    if (!token) return;
    const site = siteId ?? (typeof localStorage !== 'undefined' ? localStorage.getItem('sentinel-site') ?? undefined : undefined) ?? process.env.NEXT_PUBLIC_SITE_ID;
    if (!site) return;
    const url = process.env.NEXT_PUBLIC_WS_URL ?? 'http://localhost:3000';
    const sock: Socket = io(url, { auth: { token, siteId: site } });
    sock.on('event:new', (e: SentinelEvent) => setEvents((prev) => [e, ...prev].slice(0, 100)));
    sock.on('health:update', (h: Record<string, unknown>) => setHealth(h));
    return () => {
      sock.disconnect();
    };
  }, [token, siteId]);

  return { events, health };
}
