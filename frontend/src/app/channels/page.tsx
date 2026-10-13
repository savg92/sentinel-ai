'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { LanguageSwitch, useLocale } from '../../components/LocaleProvider';

interface ChannelState {
  channel: string;
  enabled: boolean;
  threshold: number;
  configured: boolean;
  requiredConfig?: string[];
}

export default function ChannelsPage() {
  const [channels, setChannels] = useState<ChannelState[]>([]);
  const [result, setResult] = useState('');
  const [thresholds, setThresholds] = useState<Record<string, string>>({});
  const [configs, setConfigs] = useState<Record<string, string>>({});
  const [locales, setLocales] = useState<Record<string, string>>({});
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

  async function save(c: ChannelState) {
    let config: Record<string, unknown> | undefined;
    const raw = (configs[c.channel] ?? '').trim();
    if (raw) {
      try {
        config = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        setResult(`${c.channel}: invalid JSON`);
        return;
      }
    }
    if (locales[c.channel]) config = { ...(config ?? {}), locale: locales[c.channel] };
    const threshold = thresholds[c.channel] !== undefined && thresholds[c.channel] !== '' ? Number(thresholds[c.channel]) : undefined;
    const res = await api(`/notifications/channels/${c.channel}`, { method: 'PUT', body: JSON.stringify({ config, threshold }) });
    if (res.ok) {
      setChannels((await res.json()) as ChannelState[]);
      setResult(`${c.channel}: OK`);
    } else {
      setResult(`${c.channel}: failed (${res.status})`);
    }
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
            <div>
              <input
                placeholder={tr('channels.threshold')}
                value={thresholds[c.channel] ?? String(c.threshold)}
                onChange={(e) => setThresholds((t) => ({ ...t, [c.channel]: e.target.value }))}
                inputMode="numeric"
                style={{ width: 90 }}
              />{' '}
              <input
                placeholder={tr('channels.configPh')}
                value={configs[c.channel] ?? ''}
                onChange={(e) => setConfigs((t) => ({ ...t, [c.channel]: e.target.value }))}
                style={{ width: 320 }}
              />{' '}
              <label>
                {tr('channels.localeLabel')}{' '}
                <select value={locales[c.channel] ?? ''} onChange={(e) => setLocales((t) => ({ ...t, [c.channel]: e.target.value }))}>
                  <option value="">en</option>
                  <option value="en">en</option>
                  <option value="es">es</option>
                  <option value="de">de</option>
                </select>
              </label>{' '}
              <button onClick={() => save(c)}>{tr('channels.save')}</button>
            </div>
          </li>
        ))}
      </ul>
      {result && <p>{result}</p>}
    </main>
  );
}
