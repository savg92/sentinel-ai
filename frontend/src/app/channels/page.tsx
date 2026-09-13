'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { LanguageSwitch, useLocale } from '../../components/LocaleProvider';

interface ChannelState {
  channel: string;
  enabled: boolean;
  threshold: number;
  configured: boolean;
}

export default function ChannelsPage() {
  const [channels, setChannels] = useState<ChannelState[]>([]);
  const [result, setResult] = useState('');
  const { tr } = useLocale();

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
      <LanguageSwitch />
      <h1>{tr('channels.title')}</h1>
      <p>{tr('channels.note')}</p>
      <ul>
        {channels.map((c) => (
          <li key={c.channel}>
            <strong>{tr('channels.row', { channel: c.channel, state: c.enabled ? tr('channels.stateOn') : tr('channels.stateOff'), threshold: c.threshold, cfg: c.configured ? tr('channels.configured') : tr('channels.notConfigured') })}</strong>{' '}
            <button onClick={() => toggle(c)}>{c.enabled ? tr('channels.disable') : tr('channels.enable')}</button>{' '}
            <button onClick={() => test(c.channel)}>{tr('channels.testSend')}</button>
          </li>
        ))}
      </ul>
      {result && <p>{result}</p>}
    </main>
  );
}
