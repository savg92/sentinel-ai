import { useEffect, useState, type ReactNode } from 'react';
import { ShieldCheck } from 'lucide-react';
import {
  api,
  errorMessage,
  getAccessToken,
  setAccessToken,
  tryFrigateSso,
  tryRefresh,
} from '../lib/api';
import { QueryProvider } from '../components/QueryProvider';
import { LocaleProvider, useLocale } from '../components/LocaleProvider';
import { ToastProvider } from '../components/Toast';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import type { Site } from '../lib/types';

type Phase = 'checking' | 'ready' | 'mfa' | 'login';

/**
 * Sentinel features live inside Frigate's Settings/System, so they need the
 * same auth and site selection the old /sentinel shell provided — without a
 * second shell. Keep this file free of Frigate imports so upstream merges
 * only touch the one-line mounts in Settings.tsx / System.tsx.
 */
function SentinelSession({ children }: { children: ReactNode }) {
  const { tr } = useLocale();
  const [phase, setPhase] = useState<Phase>('checking');
  const [mfaToken, setMfaToken] = useState('');
  const [setupSecret, setSetupSecret] = useState('');
  const [setupUrl, setSetupUrl] = useState('');
  const [code, setCode] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [sites, setSites] = useState<Site[]>([]);
  const [siteId, setSiteId] = useState('');

  // A site must be selected before the children mount: every Sentinel query
  // sends X-Site-ID, and mounting without one answers 403 site_forbidden.
  async function ensureSite(): Promise<boolean> {
    const res = await api('/sites');
    if (!res.ok) return false;
    const list = (await res.json()) as Site[];
    setSites(list);
    let stored = '';
    try {
      stored = localStorage.getItem('sentinel-site') ?? '';
    } catch {
      /* private mode */
    }
    if (!stored && list.length > 0) {
      stored = list[0].id;
      try {
        localStorage.setItem('sentinel-site', stored);
      } catch {
        /* private mode */
      }
    }
    setSiteId(stored);
    return true;
  }

  async function finish(): Promise<boolean> {
    if (!(await ensureSite())) return false;
    setPhase('ready');
    return true;
  }

  // A stored access token is only useful while it is unexpired; using an
  // expired one guarantees a 401 before the refresh path runs.
  function tokenValid(): boolean {
    const token = getAccessToken();
    if (!token) return false;
    try {
      const part = token.split('.')[1] ?? '';
      const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
      const payload = JSON.parse(
        atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '=')),
      ) as { exp?: number };
      return typeof payload.exp === 'number' && payload.exp * 1000 > Date.now() + 5000;
    } catch {
      return false;
    }
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (tokenValid()) {
        if (!cancelled && (await finish())) return;
      }
      if (await tryRefresh()) {
        if (!cancelled && (await finish())) return;
      }
      const sso = await tryFrigateSso();
      if (cancelled) return;
      if (sso?.accessToken) {
        setAccessToken(sso.accessToken);
        await finish();
        return;
      }
      if (sso?.mfaToken) {
        setMfaToken(sso.mfaToken);
        if (sso.mfaSetupRequired) {
          setSetupSecret(sso.secret ?? '');
          setSetupUrl(sso.otpauthUrl ?? '');
        }
        setMsg(tr('auth.ssoMfaTitle'));
        setPhase('mfa');
        return;
      }
      setPhase('login');
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submitLogin(e: React.FormEvent) {
    e.preventDefault();
    const res = await api('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    if (!res.ok) {
      setMsg(await errorMessage(tr, res));
      return;
    }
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
      await finish();
      return;
    }
    if (body.mfaToken) {
      setMfaToken(body.mfaToken);
      if (body.mfaSetupRequired) {
        setSetupSecret(body.secret ?? '');
        setSetupUrl(body.otpauthUrl ?? '');
      }
      setMsg(tr('auth.mfaTitle'));
      setPhase('mfa');
      return;
    }
    setMsg(tr('auth.invalid'));
  }

  async function submitMfa(e: React.FormEvent) {
    e.preventDefault();
    if (setupSecret) {
      const enable = await api('/auth/mfa/enable', {
        method: 'POST',
        body: JSON.stringify({ mfaToken, code }),
      });
      if (!enable.ok) {
        setMsg(tr('auth.invalid'));
        return;
      }
    }
    const res = await api('/auth/mfa/verify', {
      method: 'POST',
      body: JSON.stringify({ mfaToken, code }),
    });
    if (!res.ok) {
      setMsg(tr('auth.invalid'));
      return;
    }
    const body = (await res.json()) as { accessToken?: string };
    if (body.accessToken) setAccessToken(body.accessToken);
    await finish();
  }

  function changeSite(next: string) {
    setSiteId(next);
    try {
      if (next) localStorage.setItem('sentinel-site', next);
      else localStorage.removeItem('sentinel-site');
    } catch {
      /* private mode */
    }
    // Sentinel pages cache per-site data; a reload is the only guarantee no
    // stale rows from the previous site render after the switch.
    window.location.reload();
  }

  if (phase === 'checking') {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-muted-foreground">
        {tr('auth.ssoChecking')}
      </div>
    );
  }

  if (phase !== 'ready') {
    return (
      <div className="mx-auto max-w-md py-8">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="size-5" /> Sentinel AI
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {phase === 'mfa' ? (
              <form onSubmit={submitMfa} className="space-y-4">
                {setupSecret && (
                  <div className="space-y-2 text-sm">
                    <p>
                      {tr('mfa.secretLabel')}:{' '}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono">{setupSecret}</code>
                    </p>
                    <p className="break-all">
                      {tr('mfa.urlLabel')}:{' '}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono">{setupUrl}</code>
                    </p>
                  </div>
                )}
                <div className="space-y-2">
                  <Label htmlFor="sentinel-mfa">{tr('auth.mfaPlaceholder')}</Label>
                  <Input
                    id="sentinel-mfa"
                    placeholder={tr('auth.mfaPlaceholder')}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    required
                    inputMode="numeric"
                  />
                </div>
                <Button type="submit" className="w-full">
                  {tr('auth.mfaSubmit')}
                </Button>
              </form>
            ) : (
              <form onSubmit={submitLogin} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="sentinel-user">{tr('auth.username')}</Label>
                  <Input
                    id="sentinel-user"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="sentinel-pass">{tr('auth.password')}</Label>
                  <Input
                    id="sentinel-pass"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </div>
                <Button type="submit" className="w-full">
                  {tr('auth.submit')}
                </Button>
              </form>
            )}
            {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {sites.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">{tr('site.label')}</span>
          <select
            value={siteId}
            onChange={(e) => changeSite(e.target.value)}
            className="flex h-9 rounded-md border border-border bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.org})
              </option>
            ))}
          </select>
        </div>
      )}
      {children}
    </div>
  );
}

/** Providers the Sentinel pages expect, mounted only where a feature renders. */
export function SentinelFeature({ children }: { children: ReactNode }) {
  return (
    <QueryProvider>
      <LocaleProvider>
        <ToastProvider>
          <SentinelSession>{children}</SentinelSession>
        </ToastProvider>
      </LocaleProvider>
    </QueryProvider>
  );
}
