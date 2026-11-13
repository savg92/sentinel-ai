import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogIn } from 'lucide-react';
import { api, setAccessToken, tryFrigateSso, tryRefresh } from '../lib/api';
import { LanguageSwitch, useLocale } from '../components/LocaleProvider';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';

export default function LoginPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [mfaToken, setMfaToken] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [setupSecret, setSetupSecret] = useState('');
  const [setupUrl, setSetupUrl] = useState('');
  const [checking, setChecking] = useState(true);
  const { tr } = useLocale();
  const navigate = useNavigate();

  // One login for the whole UI: if this origin already has a Frigate session,
  // trade it for a Sentinel token instead of showing a second password form.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Returning users (access token expired, refresh cookie still valid)
      // must not be asked for a second factor again. Only fall through to
      // Frigate SSO when there is no usable Sentinel session at all.
      if (await tryRefresh()) {
        if (!cancelled) navigate('/sentinel', { replace: true });
        return;
      }
      const sso = await tryFrigateSso();
      if (cancelled) return;
      if (sso?.accessToken) {
        setAccessToken(sso.accessToken);
        navigate('/sentinel', { replace: true });
        return;
      }
      if (sso?.mfaToken) {
        setMfaToken(sso.mfaToken);
        if (sso.mfaSetupRequired) {
          setSetupSecret(sso.secret ?? '');
          setSetupUrl(sso.otpauthUrl ?? '');
        }
        setMsg(tr('auth.ssoMfaTitle'));
      }
      setChecking(false);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const res = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
    if (res.ok) {
      const body = (await res.json()) as {
        accessToken?: string;
        mfaRequired?: boolean;
        mfaSetupRequired?: boolean;
        mfaToken?: string;
        secret?: string;
        otpauthUrl?: string;
      };
      if (body.accessToken) {
        setAccessToken(body.accessToken);
        navigate('/sentinel');
      } else if (body.mfaToken) {
        // Second step: existing enrollment (mfaRequired) or mandatory first
        // enrollment (mfaSetupRequired) — both finish through the same code.
        setMfaToken(body.mfaToken);
        if (body.mfaSetupRequired) {
          setSetupSecret(body.secret ?? '');
          setSetupUrl(body.otpauthUrl ?? '');
        }
        setMsg(tr('auth.mfaTitle'));
        return;
      } else {
        setMsg(tr('auth.invalid'));
        return;
      }
    } else if (res.status === 401) {
      setMsg(tr('auth.invalid'));
    } else {
      setMsg(tr('auth.failed', { status: res.status }));
    }
  }

  async function submitMfa(e: React.FormEvent) {
    e.preventDefault();
    // Mandatory-enrollment logins must enroll before verifying: same code,
    // enable first (idempotent once enabled), then verify into a session.
    if (setupSecret) {
      const enable = await api('/auth/mfa/enable', { method: 'POST', body: JSON.stringify({ mfaToken, code: mfaCode }) });
      if (!enable.ok) {
        setMsg(tr('auth.invalid'));
        return;
      }
    }
    const res = await api('/auth/mfa/verify', { method: 'POST', body: JSON.stringify({ mfaToken, code: mfaCode }) });
    if (res.ok) {
      const body = (await res.json()) as { accessToken?: string };
      if (body.accessToken) setAccessToken(body.accessToken);
      setMfaToken('');
      setSetupSecret('');
      navigate('/sentinel');
    } else {
      setMsg(tr('auth.invalid'));
    }
  }

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col justify-center gap-4">
      <div className="flex justify-end">
        <LanguageSwitch />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{tr('auth.title')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {checking ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{tr('auth.ssoChecking')}</p>
          ) : !mfaToken ? (
            <form onSubmit={submit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="username">{tr('auth.username')}</Label>
                <Input id="username" placeholder={tr('auth.username')} value={username} onChange={(e) => setUsername(e.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">{tr('auth.password')}</Label>
                <Input id="password" placeholder={tr('auth.password')} type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </div>
              <Button type="submit" className="w-full">
                <LogIn /> {tr('auth.submit')}
              </Button>
            </form>
          ) : (
            <form onSubmit={submitMfa} className="space-y-4">
              {setupSecret && (
                <div className="space-y-2 text-sm">
                  <p>{tr('mfa.secretLabel')}: <code className="rounded bg-muted px-1 py-0.5 font-mono">{setupSecret}</code></p>
                  <p className="break-all">
                    {tr('mfa.urlLabel')}: <code className="rounded bg-muted px-1 py-0.5 font-mono">{setupUrl}</code>
                  </p>
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="mfa">{tr('auth.mfaPlaceholder')}</Label>
                <Input id="mfa" placeholder={tr('auth.mfaPlaceholder')} value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} required inputMode="numeric" />
              </div>
              <Button type="submit" className="w-full">{tr('auth.mfaSubmit')}</Button>
            </form>
          )}
          {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
