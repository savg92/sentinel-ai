import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useState, type ReactNode } from 'react';
import {
  Activity,
  Bell,
  Camera,
  Eye,
  Gauge,
  KeyRound,
  LayoutDashboard,
  LogOut,
  ScanFace,
  ScrollText,
  Shapes,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { api, clearAccessToken } from '../lib/api';
import { useSites } from '../lib/queries/misc';
import { cn } from '../lib/utils';
import type { Dict } from '../lib/format';
import { LanguageSwitch, useLocale } from './LocaleProvider';
import { Separator } from './ui/separator';

const LINKS: Array<{ to: string; key: keyof Dict; icon: typeof LayoutDashboard }> = [
  { to: '/sentinel', key: 'nav.dashboard', icon: LayoutDashboard },
  { to: '/sentinel/cameras', key: 'nav.cameras', icon: Camera },
  { to: '/sentinel/watch', key: 'nav.watch', icon: Eye },
  { to: '/sentinel/zones', key: 'nav.zones', icon: Shapes },
  { to: '/sentinel/rules', key: 'nav.rules', icon: SlidersHorizontal },
  { to: '/sentinel/events', key: 'nav.events', icon: Activity },
  { to: '/sentinel/faces', key: 'nav.faces', icon: ScanFace },
  { to: '/sentinel/channels', key: 'nav.channels', icon: Bell },
  { to: '/sentinel/analytics', key: 'nav.analytics', icon: Gauge },
  { to: '/sentinel/users', key: 'nav.users', icon: Users },
  { to: '/sentinel/audit', key: 'nav.audit', icon: ScrollText },
  { to: '/sentinel/mfa', key: 'nav.mfa', icon: KeyRound },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = useLocation().pathname;
  const navigate = useNavigate();
  const { tr } = useLocale();
  const [siteId, setSiteId] = useState('');
  const { data: sites = [] } = useSites();

  useEffect(() => {
    const onExpired = () => {
      clearAccessToken();
      navigate('/sentinel/login');
    };
    window.addEventListener('sentinel:auth-expired', onExpired);
    return () => window.removeEventListener('sentinel:auth-expired', onExpired);
  }, [navigate]);

  useEffect(() => {
    let stored = '';
    try {
      stored = localStorage.getItem('sentinel-site') ?? '';
    } catch {
      /* private mode */
    }
    // Single-site deployments select themselves: no banner, no friction.
    if (!stored && sites.length === 1) changeSite(sites[0].id);
    else setSiteId(stored);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, sites]);

  const changeSite = (v: string) => {
    setSiteId(v);
    try {
      if (v) localStorage.setItem('sentinel-site', v);
      else localStorage.removeItem('sentinel-site');
    } catch {
      /* private mode */
    }
    // Every route fetches site-scoped data on mount: a full reload is the
    // only way to guarantee nothing renders another site's leftovers.
    window.location.reload();
  };

  const activeSite = sites.find((s) => s.id === siteId);

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <aside className="flex w-60 shrink-0 flex-col border-r border-border bg-card">
        <div className="px-5 pb-4 pt-5">
          <a href="/" className="flex items-center gap-2" title="Back to NVR">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-primary font-bold text-primary-foreground">S</span>
            <span className="font-semibold tracking-tight">Sentinel AI</span>
          </a>
          {activeSite && <p className="mt-1 truncate pl-10 text-xs text-muted-foreground">{activeSite.name} · {activeSite.org}</p>}
        </div>
        <Separator />
        <nav className="flex flex-col gap-1 overflow-y-auto p-3">
          {LINKS.map((l) => {
            const active = l.to === '/sentinel' ? pathname === '/sentinel' : pathname.startsWith(l.to);
            const Icon = l.icon;
            return (
              <Link
                key={l.to}
                to={l.to}
                className={cn(
                  'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors hover:bg-accent hover:text-accent-foreground',
                  active ? 'bg-accent font-medium text-accent-foreground' : 'text-muted-foreground',
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{tr(l.key)}</span>
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto space-y-3 p-4">
          <Separator />
          {sites.length > 1 && !siteId && (
            <p className="rounded-md border border-destructive/50 bg-destructive/10 p-2 text-xs">{tr('site.required')}</p>
          )}
          <LanguageSwitch />
          {sites.length > 1 && (
            <div>
              <div className="mb-1 text-xs font-medium text-muted-foreground">{tr('site.label')}</div>
              <select
                value={siteId}
                onChange={(e) => changeSite(e.target.value)}
                className="flex h-9 w-full rounded-md border border-border bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <option value="">—</option>
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.org})
                  </option>
                ))}
              </select>
            </div>
          )}
          <button
            onClick={async () => {
              await api('/auth/logout', { method: 'POST' }).catch(() => null);
              // Unified login: drop the Frigate session too, otherwise the
              // login page would immediately SSO straight back in.
              await fetch('/api/logout', { credentials: 'include', redirect: 'manual' }).catch(() => null);
              clearAccessToken();
              navigate('/sentinel/login');
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            <span>{tr('auth.logout')}</span>
          </button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-6 lg:p-8">{children}</main>
    </div>
  );
}
