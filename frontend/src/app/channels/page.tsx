'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';

interface ChannelState {
  channel: string;
  enabled: boolean;
  threshold: number;
  configured: boolean;
}

export default function ChannelsPage() {
  const [channels, setChannels] = useState<ChannelState[]>([]);
  const [result, setResult] = useState('');

  async function refresh() {
    const res = await api('/notifications/channels');
    if (res.ok) setChannels((await res.json()) as ChannelState[]);
  }

  useEffect(() => {
    refresh().catch(() => setChannels([]));
  }, []);

  async function toggle(c: ChannelState) {
    const res = await api(`/notifications/channels/${c.channel}`, { method: 'PUT', body: JSON.stringify({ enabled: !c.enabled }) });
    if (res.ok) setChannels((await res.json()) as ChannelState[]);
  }

  async function test(channel: string) {
    const res = await api(`/notifications/channels/${channel}/test`, { method: 'POST' });
    setResult(`${channel}: ${res.ok ? JSON.stringify(await res.json()) : `failed (${res.status})`}`);
  }

  return (
    <main>
      <h1>Notification channels (FR-NFS-02)</h1>
      <p>Channel credentials are configured server-side (secrets + channel config JSON); this page only toggles and test-sends.</p>
      <ul>
        {channels.map((c) => (
          <li key={c.channel}>
            <strong>{c.channel}</strong> — {c.enabled ? 'enabled' : 'disabled'} (threshold {c.threshold}, {c.configured ? 'configured' : 'not configured'}){' '}
            <button onClick={() => toggle(c)}>{c.enabled ? 'Disable' : 'Enable'}</button>{' '}
            <button onClick={() => test(c.channel)}>Test send</button>
          </li>
        ))}
      </ul>
      {result && <p>{result}</p>}
    </main>
  );
}
