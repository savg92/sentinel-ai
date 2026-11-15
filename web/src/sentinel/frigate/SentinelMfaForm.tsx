import { useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { api, errorMessage, setAccessToken } from '../lib/api';
import { useLocale } from '../components/LocaleProvider';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';

export interface SentinelMfaFormProps {
  /** Short-lived token from /auth/frigate or /auth/login. */
  mfaToken: string;
  /** Present only for first-time enrollment; shows the secret to scan. */
  secret?: string;
  otpauthUrl?: string;
  onSuccess: (accessToken: string) => void;
}

/**
 * Sentinel's second factor, rendered by Frigate's login form. This is the only
 * place the MFA challenge belongs: Settings pages assume an established
 * session and must never ask for a code themselves.
 */
export default function SentinelMfaForm({
  mfaToken,
  secret,
  otpauthUrl,
  onSuccess,
}: SentinelMfaFormProps) {
  const { tr } = useLocale();
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    try {
      // Enrollment: confirm the authenticator before the token is accepted.
      if (secret) {
        const enable = await api('/auth/mfa/enable', {
          method: 'POST',
          body: JSON.stringify({ mfaToken, code }),
        });
        if (!enable.ok) {
          setMsg(await errorMessage(tr, enable));
          return;
        }
      }
      const res = await api('/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({ mfaToken, code }),
      });
      if (!res.ok) {
        setMsg(await errorMessage(tr, res));
        return;
      }
      const body = (await res.json()) as { accessToken?: string };
      if (!body.accessToken) {
        setMsg(tr('auth.invalid'));
        return;
      }
      setAccessToken(body.accessToken);
      onSuccess(body.accessToken);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="size-5" /> Sentinel AI
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">{tr('auth.ssoMfaTitle')}</p>
        {secret && (
          <div className="space-y-2 text-sm">
            <p>
              {tr('mfa.secretLabel')}:{' '}
              <code className="rounded bg-muted px-1 py-0.5 font-mono">{secret}</code>
            </p>
            <p className="break-all">
              {tr('mfa.urlLabel')}:{' '}
              <code className="rounded bg-muted px-1 py-0.5 font-mono">{otpauthUrl}</code>
            </p>
          </div>
        )}
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="sentinel-mfa-code">{tr('auth.mfaPlaceholder')}</Label>
            <Input
              id="sentinel-mfa-code"
              placeholder={tr('auth.mfaPlaceholder')}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
            />
          </div>
          <Button type="submit" className="w-full" disabled={busy}>
            {tr('auth.mfaSubmit')}
          </Button>
        </form>
        {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
      </CardContent>
    </Card>
  );
}
