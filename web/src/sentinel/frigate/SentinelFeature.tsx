import { useEffect, useState, type ReactNode } from 'react';
import { LogIn, ShieldCheck } from 'lucide-react';
import {
  api,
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
import type { Site } from '../lib/types';

type Phase = 'checking' | 'ready' | 'notice';

/** Where to send the user back after the login page finishes MFA. */
function currentPath(): string {
  return window.location.pathname + window.location.search;
}

/** Login lives on Frigate's own entry point, outside the SPA router. */
function loginUrl(next: string): string {
  const base = `${window.location.protocol}//${window.location.host}${window.baseUrl || '/'}`;
  return `${base.replace(/\/$/, '')}/login?next=${encodeURIComponent(next)}`;
}

/**
 * Sentinel features live inside Frigate's Settings/System, so they need the
 * same auth and site selection the old /sentinel shell provided — without a
 * second shell. Authentication is established at Frigate's login page; this
 * component only bootstraps an existing session and otherwise links back to
 * that page. Keep it free of Frigate imports so upstream merges only touch the
 * one-line mounts in Settings.tsx / System.tsx.
 */
function SentinelSession({ children }: { children: ReactNode }) {
  const { tr } = useLocale();
  const [phase, setPhase] = useState<Phase>('checking');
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
      // Silent SSO only succeeds when the global MFA policy is off or this
      // user already completed it at login. A pending MFA challenge is never
      // rendered here — the login page owns that step.
      const sso = await tryFrigateSso();
      if (cancelled) return;
      if (sso?.accessToken) {
        setAccessToken(sso.accessToken);
        await finish();
        return;
      }
      setPhase('notice');
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  if (phase === 'notice') {
    return (
      <div className="mx-auto max-w-md py-8">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="size-5" /> Sentinel AI
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">{tr('auth.sessionRequired')}</p>
            <Button asChild className="w-full">
              <a href={loginUrl(currentPath())}>
                <LogIn className="mr-2 size-4" /> {tr('auth.signIn')}
              </a>
            </Button>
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
