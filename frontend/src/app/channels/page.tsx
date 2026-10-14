'use client';
import { useState } from 'react';
import { Save } from 'lucide-react';
import { useChannels, useTestChannel, useUpdateChannel } from '../../lib/queries/misc';
import type { NotificationChannel } from '../../lib/types';
import { useLocale } from '../../components/LocaleProvider';
import { Button } from '../../components/ui/button';
import { Card, CardContent } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';

export default function ChannelsPage() {
  const { data: channels = [], isLoading } = useChannels();
  const updateChannel = useUpdateChannel();
  const testChannel = useTestChannel();
  const [result, setResult] = useState('');
  const [thresholds, setThresholds] = useState<Record<string, string>>({});
  const [configs, setConfigs] = useState<Record<string, string>>({});
  const [locales, setLocales] = useState<Record<string, string>>({});
  const { tr } = useLocale();

  async function toggle(c: NotificationChannel) {
    await updateChannel.mutateAsync({ channel: c.channel, body: { enabled: !c.enabled } }).catch(() => null);
  }

  async function test(channel: string) {
    try {
      const body = await testChannel.mutateAsync(channel);
      setResult(`${channel}: ${JSON.stringify(body)}`);
    } catch (err) {
      setResult(`${channel}: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }

  async function save(c: NotificationChannel) {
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
    try {
      await updateChannel.mutateAsync({ channel: c.channel, body: { config, threshold } });
      setResult(`${c.channel}: OK`);
    } catch (err) {
      setResult(`${c.channel}: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{tr('channels.title')}</h1>
      <p className="text-sm text-muted-foreground">{tr('channels.note')}</p>
      <Card>
        <CardContent className="pt-6">
          {isLoading ? (
            <p className="text-sm text-muted-foreground">{tr('events.loading')}</p>
          ) : (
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
          )}
        </CardContent>
      </Card>
      {result && <p className="text-sm text-muted-foreground">{result}</p>}
    </div>
  );
}
