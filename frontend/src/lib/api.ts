const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000/api/v1';

import type { Dict } from './format';

let accessToken = '';

export function setAccessToken(t: string) {
  accessToken = t;
  try {
    if (t) localStorage.setItem('sentinel-token', t);
    else localStorage.removeItem('sentinel-token');
  } catch {
    /* private mode */
  }
}

export function getAccessToken(): string {
  if (!accessToken) {
    try {
      accessToken = localStorage.getItem('sentinel-token') ?? '';
    } catch {
      /* private mode */
    }
  }
  return accessToken;
}

export function clearAccessToken(): void {
  accessToken = '';
  try {
    localStorage.removeItem('sentinel-token');
  } catch {
    /* private mode */
  }
}

/** Human-readable request failure; never a bare status code. */
export async function errorMessage(tr: (key: keyof Dict, vars?: Record<string, string | number>) => string, res: Response): Promise<string> {
  if (res.status === 403) {
    try {
      const body = (await res.clone().json()) as { error?: string };
      if (body?.error === 'site_forbidden') {
        // Same status for both cases — disambiguate client-side so the
        // message tells the operator exactly what to fix.
        if (!currentSite()) return tr('errors.siteForbidden');
        return tr('errors.siteRejected');
      }
    } catch {
      /* fall through to status */
    }
  }
  if (res.status === 401) return tr('auth.invalid');
  return `failed (${res.status})`;
}

function currentSite(explicit?: string): string | undefined {
  if (explicit) return explicit;
  try {
    return localStorage.getItem('sentinel-site') ?? undefined;
  } catch {
    return undefined;
  }
}

export async function api(path: string, init: RequestInit = {}, opts: { siteId?: string } = {}) {
  const send = (site?: string) =>
    fetch(`${API}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...(site ? { 'X-Site-ID': site } : {}),
        ...(init.headers ?? {}),
      },
      credentials: 'include', // HttpOnly refresh cookie (07-security.md §2.2)
    });
  const res = await send(currentSite(opts.siteId));
  if (res.status === 401) {
    // Try refresh once, then retry.
    const r = await fetch(`${API}/auth/refresh`, { method: 'POST', credentials: 'include' });
    if (r.ok) {
      const body = (await r.json()) as { accessToken?: string };
      if (body.accessToken) setAccessToken(body.accessToken);
      return send(currentSite(opts.siteId));
    }
  }
  return res;
}
