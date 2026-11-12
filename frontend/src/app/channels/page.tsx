'use client';
import { useState } from 'react';
import { Save } from 'lucide-react';
import { useChannels, useTestChannel, useUpdateChannel } from '../../lib/queries/misc';
import type { NotificationChannel } from '../../lib/types';
import type { Dict } from '../../lib/format';
import { useLocale } from '../../components/LocaleProvider';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';

const CHANNEL_LABELS: Record<string, string> = {
  telegram: 'Telegram',
  email: 'Email',
  push: 'Push',
  sms: 'SMS',
  discord: 'Discord',
  slack: 'Slack',
  mqtt: 'MQTT',
  webhook: 'Webhook',
};

interface FieldDef {
  key: string;
  labelKey: keyof Dict;
  optional?: boolean;
  /** `headers` accepts one `Name: value` per line instead of raw JSON. */
  kind?: 'headers';
  placeholder?: string;
}

/** Per-channel settings an operator actually needs. Everything else
 * (bot tokens, SMTP, Twilio secrets) stays server-side. */
const FIELDS: Record<string, FieldDef[]> = {
  telegram: [{ key: 'chatId', labelKey: 'channels.field.chatId' }],
  email: [{ key: 'to', labelKey: 'channels.field.to', placeholder: 'ops@example.com' }],
  push: [{ key: 'webhookUrl', labelKey: 'channels.field.webhookUrl', placeholder: 'https://…' }],
  sms: [
    { key: 'accountSid', labelKey: 'channels.field.accountSid', placeholder: 'AC…' },
    { key: 'to', labelKey: 'channels.field.to', placeholder: '+1555…' },
    { key: 'from', labelKey: 'channels.field.from', placeholder: '+1555…' },
    { key: 'authToken', labelKey: 'channels.field.authToken', optional: true },
  ],
  discord: [{ key: 'webhookUrl', labelKey: 'channels.field.webhookUrl', placeholder: 'https://discord.com/api/webhooks/…' }],
  slack: [{ key: 'webhookUrl', labelKey: 'channels.field.webhookUrl', placeholder: 'https://hooks.slack.com/…' }],
  mqtt: [{ key: 'topic', labelKey: 'channels.field.topic', optional: true, placeholder: 'sentinel/alerts' }],
  webhook: [
    { key: 'url', labelKey: 'channels.field.url', optional: true, placeholder: 'https://…' },
    { key: 'method', labelKey: 'channels.field.method', optional: true, placeholder: 'POST' },
    { key: 'headers', labelKey: 'channels.field.headers', optional: true, kind: 'headers', placeholder: 'Authorization: Bearer …' },
  ],
};

export default function ChannelsPage() {
  const { data: channels = [], isLoading } = useChannels();
  const updateChannel = useUpdateChannel();
  const testChannel = useTestChannel();
  const [result, setResult] = useState('');
  const [thresholds, setThresholds] = useState<Record<string, string>>({});
  const [values, setValues] = useState<Record<string, Record<string, string>>>({});
  const [locales, setLocales] = useState<Record<string, string>>({});
  const { tr } = useLocale();

  function setValue(channel: string, key: string, value: string) {
    setValues((all) => ({ ...all, [channel]: { ...(all[channel] ?? {}), [key]: value } }));
  }

  async function toggle(c: NotificationChannel) {
    await updateChannel.mutateAsync({ channel: c.channel, body: { enabled: !c.enabled } }).catch(() => null);
  }

  async function test(channel: string) {
    try {
      const body = await testChannel.mutateAsync(channel);
      setResult(`${CHANNEL_LABELS[channel] ?? channel}: ${JSON.stringify(body)}`);
    } catch (err) {
      setResult(`${CHANNEL_LABELS[channel] ?? channel}: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }

  async function save(c: NotificationChannel) {
    const entered = values[c.channel] ?? {};
    const config: Record<string, unknown> = {};
    for (const field of FIELDS[c.channel] ?? []) {
      const raw = (entered[field.key] ?? '').trim();
      if (!raw) continue;
      if (field.kind === 'headers') {
        const headers: Record<string, string> = {};
        for (const line of raw.split('\n')) {
          const at = line.indexOf(':');
          if (at > 0) headers[line.slice(0, at).trim()] = line.slice(at + 1).trim();
        }
        if (Object.keys(headers).length > 0) config.headers = headers;
      } else {
        config[field.key] = raw;
      }
    }
    if (locales[c.channel]) config.locale = locales[c.channel];
    const threshold = thresholds[c.channel] !== undefined && thresholds[c.channel] !== '' ? Number(thresholds[c.channel]) : undefined;
    try {
      await updateChannel.mutateAsync({ channel: c.channel, body: { config, threshold } });
      // Saved fields are not echoed back (they may hold credentials), so clear
      // them instead of pretending they are still "current".
      setValues((all) => ({ ...all, [c.channel]: {} }));
      setResult(`${CHANNEL_LABELS[c.channel] ?? c.channel}: ${tr('channels.saved')}`);
    } catch (err) {
      setResult(`${CHANNEL_LABELS[c.channel] ?? c.channel}: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{tr('channels.title')}</h1>
      <p className="text-sm text-muted-foreground">{tr('channels.note')}</p>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">{tr('events.loading')}</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {channels.map((c) => {
            const fields = FIELDS[c.channel] ?? [];
            return (
              <Card key={c.channel}>
                <CardContent className="space-y-4 pt-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">{CHANNEL_LABELS[c.channel] ?? c.channel}</span>
                      <Badge variant={c.enabled ? 'default' : 'secondary'}>{c.enabled ? tr('channels.stateOn') : tr('channels.stateOff')}</Badge>
                      <Badge variant="outline">{c.configured ? tr('channels.configured') : tr('channels.notConfigured')}</Badge>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => toggle(c)}>
                      {c.enabled ? tr('channels.disable') : tr('channels.enable')}
                    </Button>
                  </div>

                  {fields.length > 0 ? (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {fields.map((field) => {
                        const id = `${c.channel}-${field.key}`;
                        const label = `${tr(field.labelKey)}${field.optional ? ` (${tr('channels.optional')})` : ''}`;
                        return (
                          <div key={field.key} className={field.kind === 'headers' ? 'space-y-1 sm:col-span-2' : 'space-y-1'}>
                            <Label htmlFor={id}>{label}</Label>
                            {field.kind === 'headers' ? (
                              <textarea
                                id={id}
                                rows={2}
                                placeholder={field.placeholder ?? tr('channels.keepCurrent')}
                                value={values[c.channel]?.[field.key] ?? ''}
                                onChange={(e) => setValue(c.channel, field.key, e.target.value)}
                                className="flex w-full rounded-md border border-border bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                              />
                            ) : (
                              <Input
                                id={id}
                                type={field.key === 'authToken' ? 'password' : 'text'}
                                placeholder={field.placeholder ?? tr('channels.keepCurrent')}
                                value={values[c.channel]?.[field.key] ?? ''}
                                onChange={(e) => setValue(c.channel, field.key, e.target.value)}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">{tr('channels.noSettings')}</p>
                  )}

                  <p className="text-xs text-muted-foreground">{tr('channels.keepCurrent')}</p>

                  <div className="flex flex-wrap items-end gap-3">
                    <div className="space-y-1">
                      <Label htmlFor={`${c.channel}-threshold`}>{tr('channels.threshold')}</Label>
                      <Input
                        id={`${c.channel}-threshold`}
                        value={thresholds[c.channel] ?? String(c.threshold)}
                        onChange={(e) => setThresholds((t) => ({ ...t, [c.channel]: e.target.value }))}
                        inputMode="numeric"
                        className="w-24"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`${c.channel}-locale`}>{tr('channels.localeLabel')}</Label>
                      <select
                        id={`${c.channel}-locale`}
                        value={locales[c.channel] ?? ''}
                        onChange={(e) => setLocales((t) => ({ ...t, [c.channel]: e.target.value }))}
                        className="flex h-9 rounded-md border border-border bg-transparent px-3 text-sm"
                      >
                        <option value="">{tr('channels.localeDefault')}</option>
                        <option value="en">en</option>
                        <option value="es">es</option>
                        <option value="de">de</option>
                      </select>
                    </div>
                    <div className="ml-auto flex gap-2">
                      <Button variant="secondary" size="sm" onClick={() => test(c.channel)}>{tr('channels.testSend')}</Button>
                      <Button size="sm" onClick={() => save(c)}>
                        <Save /> {tr('channels.save')}
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
      {result && <p className="text-sm text-muted-foreground">{result}</p>}
    </div>
  );
}
