'use client';
import { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { useLocale } from '../../components/LocaleProvider';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';

export default function MfaPage() {
  const [secret, setSecret] = useState('');
  const [url, setUrl] = useState('');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const { tr } = useLocale();

  useEffect(() => {
    api('/auth/mfa/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && typeof d.mfaEnabled === 'boolean') setEnabled(d.mfaEnabled);
      })
      .catch(() => null);
  }, []);

  async function setup() {
    const res = await api('/auth/mfa/setup', { method: 'POST' });
    if (res.ok) {
      const body = (await res.json()) as { secret: string; otpauthUrl: string };
      setSecret(body.secret);
      setUrl(body.otpauthUrl);
      setMsg('');
    } else {
      setMsg(await errorMessage(tr, res));
    }
  }

  async function flip(path: 'enable' | 'disable') {
    const res = await api(`/auth/mfa/${path}`, { method: 'POST', body: JSON.stringify({ code }) });
    if (res.ok) {
      setEnabled(path === 'enable');
      setMsg('');
      setCode('');
    } else {
      setMsg(`failed (${res.status})`);
    }
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{tr('mfa.title')}</h1>
      <Card>
        <CardContent className="space-y-4 pt-6">
          {enabled === true && <p className="text-sm">{tr('mfa.statusOn')}</p>}
          {enabled === false && <p className="text-sm">{tr('mfa.statusOff')}</p>}
          <Button variant="secondary" onClick={setup}>
            <KeyRound /> {tr('mfa.setup')}
          </Button>
          {secret && (
            <div className="space-y-2 text-sm">
              <p>
                {tr('mfa.secretLabel')}: <code className="rounded bg-muted px-1 py-0.5 font-mono">{secret}</code>
              </p>
              <p className="break-all">
                {tr('mfa.urlLabel')}: <code className="rounded bg-muted px-1 py-0.5 font-mono">{url}</code>
              </p>
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
            }}
            className="flex flex-wrap items-end gap-3"
          >
            <div className="space-y-2">
              <Label htmlFor="mfa-code">{tr('auth.mfaPlaceholder')}</Label>
              <Input id="mfa-code" placeholder={tr('auth.mfaPlaceholder')} value={code} onChange={(e) => setCode(e.target.value)} required inputMode="numeric" />
            </div>
            <Button type="button" onClick={() => flip('enable')}>{tr('mfa.enable')}</Button>
            <Button type="button" variant="destructive" onClick={() => flip('disable')}>{tr('mfa.disable')}</Button>
          </form>
          {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
