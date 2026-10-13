'use client';
import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { useLocale } from '../../components/LocaleProvider';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';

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
    setResult(`${channel}: ${res.ok ? JSON.stringify(await res.json()) : await errorMessage(tr, res)}`);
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
      setResult(`${c.channel}: ${await errorMessage(tr, res)}`);
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{tr('channels.title')}</h1>
      <p className="text-sm text-muted-foreground">{tr('channels.note')}</p>
      <Card>
        <CardContent className="pt-6">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Channel</TableHead>
                <TableHead>State</TableHead>
                <TableHead>{tr('channels.threshold')}</TableHead>
                <TableHead>Config</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {channels.map((c) => (
                <TableRow key={c.channel}>
                  <TableCell className="font-medium">{c.channel}</TableCell>
                  <TableCell>{c.enabled ? tr('channels.stateOn') : tr('channels.stateOff')}</TableCell>
                  <TableCell>
                    <Input
                      placeholder={tr('channels.threshold')}
                      value={thresholds[c.channel] ?? String(c.threshold)}
                      onChange={(e) => setThresholds((t) => ({ ...t, [c.channel]: e.target.value }))}
                      inputMode="numeric"
                      className="w-24"
                    />
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-2">
                      <Input
                        placeholder={tr('channels.configPh')}
                        value={configs[c.channel] ?? ''}
                        onChange={(e) => setConfigs((t) => ({ ...t, [c.channel]: e.target.value }))}
                        className="w-72"
                      />
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        {tr('channels.localeLabel')}
                        <select
                          value={locales[c.channel] ?? ''}
                          onChange={(e) => setLocales((t) => ({ ...t, [c.channel]: e.target.value }))}
                          className="flex h-8 rounded-md border border-border bg-transparent px-2 text-xs"
                        >
                          <option value="">en</option>
                          <option value="en">en</option>
                          <option value="es">es</option>
                          <option value="de">de</option>
                        </select>
                      </label>
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" size="sm" onClick={() => toggle(c)}>{c.enabled ? tr('channels.disable') : tr('channels.enable')}</Button>
                      <Button variant="secondary" size="sm" onClick={() => test(c.channel)}>{tr('channels.testSend')}</Button>
                      <Button size="sm" onClick={() => save(c)}>
                        <Save /> {tr('channels.save')}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {result && <p className="text-sm text-muted-foreground">{result}</p>}
    </div>
  );
}
