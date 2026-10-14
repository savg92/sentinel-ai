'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import {
  Activity,
  Bell,
  Camera,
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
import { useRouter } from 'next/navigation';
import { api, clearAccessToken } from '../lib/api';
import { cn } from '../lib/utils';
import type { Dict } from '../lib/format';
import { LanguageSwitch, useLocale } from './LocaleProvider';
import { Separator } from './ui/separator';

const LINKS: Array<{ href: string; key: keyof Dict; icon: typeof LayoutDashboard }> = [
  { href: '/', key: 'nav.dashboard', icon: LayoutDashboard },
  { href: '/cameras', key: 'nav.cameras', icon: Camera },
  { href: '/zones', key: 'nav.zones', icon: Shapes },
  { href: '/rules', key: 'nav.rules', icon: SlidersHorizontal },
  { href: '/events', key: 'nav.events', icon: Activity },
  { href: '/faces', key: 'nav.faces', icon: ScanFace },
  { href: '/channels', key: 'nav.channels', icon: Bell },
  { href: '/analytics', key: 'nav.analytics', icon: Gauge },
  { href: '/users', key: 'nav.users', icon: Users },
  { href: '/audit', key: 'nav.audit', icon: ScrollText },
  { href: '/mfa', key: 'nav.mfa', icon: KeyRound },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { tr } = useLocale();
  const [siteId, setSiteId] = useState('');
  const [sites, setSites] = useState<Array<{ id: string; org: string; name: string }>>([]);

  useEffect(() => {
    const onExpired = () => {
      clearAccessToken();
      router.push('/login');
    };
    window.addEventListener('sentinel:auth-expired', onExpired);
    return () => window.removeEventListener('sentinel:auth-expired', onExpired);
  }, [router]);

  useEffect(() => {
    let stored = '';
    try {
      stored = localStorage.getItem('sentinel-site') ?? '';
    } catch {
      /* private mode */
    }
    // Site roster is readable with auth alone — a picker beats pasting UUIDs.
    api('/sites')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => {
        const list = Array.isArray(d) ? d : [];
        setSites(list);
        // Single-site deployments select themselves: no banner, no friction.
        if (!stored && list.length === 1) changeSite(list[0].id);
        else setSiteId(stored);
      })
      .catch(() => {
        setSites([]);
        setSiteId(stored);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  if (pathname.startsWith('/login')) {
    return <main className="min-h-screen p-6 lg:p-8">{children}</main>;
  }

  const changeSite = (v: string) => {
    setSiteId(v);
    try {
      if (v) localStorage.setItem('sentinel-site', v);
      else localStorage.removeItem('sentinel-site');
    } catch {
      /* private mode */
    }
  };

  const activeSite = sites.find((s) => s.id === siteId);

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <aside className="flex w-60 shrink-0 flex-col border-r border-border bg-card">
        <div className="px-5 pb-4 pt-5">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-primary font-bold text-primary-foreground">S</span>
            <span className="font-semibold tracking-tight">Sentinel AI</span>
          </div>
          {activeSite && <p className="mt-1 truncate pl-10 text-xs text-muted-foreground">{activeSite.name} · {activeSite.org}</p>}
        </div>
        <Separator />
        <nav className="flex flex-col gap-1 p-3">
          {LINKS.map((l) => {
            const active = l.href === '/' ? pathname === '/' : pathname.startsWith(l.href);
            const Icon = l.icon;
            return (
              <Link
                key={l.href}
                href={l.href}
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
              clearAccessToken();
              router.push('/login');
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
