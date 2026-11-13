const API = import.meta.env.VITE_API_URL ?? 'http://localhost:3000/api/v1';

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
  if (res.status === 401) {
    // No stored token means this 401 came from the login form itself: wrong
    // password. A stored (stale) token means the session expired mid-use.
    try {
      if (typeof window !== 'undefined' && localStorage.getItem('sentinel-token')) return tr('auth.sessionExpired');
    } catch {
      /* fall through */
    }
    return tr('auth.invalid');
  }
  if (res.status === 404) return tr('errors.notFound');
  if (res.status === 400 || res.status === 409 || res.status === 422) {
    // Caller-fixable errors (validation, duplicate names): surface the
    // backend's message so the operator knows exactly what to change.
    try {
      const body = (await res.clone().json()) as { message?: string | string[] };
      if (typeof body?.message === 'string') return body.message;
      if (Array.isArray(body?.message)) return body.message.join('; ');
    } catch {
      /* fall through to status */
    }
  }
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

// One refresh in flight at a time: concurrent 401s share it instead of each
// minting a rotation (which used to look like token theft server-side).
let refreshInflight: Promise<boolean> | null = null;

export function tryRefresh(): Promise<boolean> {
  if (!refreshInflight) {
    refreshInflight = (async () => {
      try {
        const r = await fetch(`${API}/auth/refresh`, { method: 'POST', credentials: 'include' });
        if (!r.ok) return false;
        const body = (await r.json()) as { accessToken?: string };
        if (body.accessToken) setAccessToken(body.accessToken);
        return true;
      } catch {
        return false;
      } finally {
        refreshInflight = null;
      }
    })();
  }
  return refreshInflight;
}

export async function api(path: string, init: RequestInit = {}, opts: { siteId?: string } = {}) {
  const hadToken = !!accessToken || !!currentToken();
  const send = async (site?: string): Promise<Response> => {
    // Module-level accessToken is empty until setAccessToken runs, so a full
    // page reload fired one guaranteed-tokenless request (401 + console
    // noise) even with a valid token in storage. Hydrate it here instead.
    const token = getAccessToken();
    try {
      return await fetch(`${API}${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(site ? { 'X-Site-ID': site } : {}),
          ...(init.headers ?? {}),
        },
        credentials: 'include', // HttpOnly refresh cookie (07-security.md §2.2)
      });
    } catch {
      // Unreachable backend (down, CORS-blocked, DNS): callers see a failed
      // response instead of an unhandled rejection killing the interaction.
      return new Response(null, { status: 0 });
    }
  };
  const res = await send(currentSite(opts.siteId));
  if (res.status === 401) {
    // Try refresh once (shared across concurrent callers), then retry.
    if (await tryRefresh()) return send(currentSite(opts.siteId));
    // Refresh failed and we had a session: it expired under us. Tell the
    // shell to route back to login instead of stranding the user.
    if (hadToken && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('sentinel:auth-expired'));
    }
  }
  return res;
}

function currentToken(): string {
  try {
    return localStorage.getItem('sentinel-token') ?? '';
  } catch {
    return '';
  }
}

export interface FrigateSsoResult {
  accessToken?: string;
  mfaRequired?: boolean;
  mfaSetupRequired?: boolean;
  mfaToken?: string;
  secret?: string;
  otpauthUrl?: string;
}

/**
 * Exchange the Frigate session cookie (same origin) for a Sentinel token.
 * Uses raw fetch: a 401 here means "not signed in to Frigate", which must not
 * trigger the refresh/expired machinery in `api()`.
 */
export async function tryFrigateSso(): Promise<FrigateSsoResult | null> {
  const controller = new AbortController();
  // Never leave the login page stuck on "Signing you in…" if Frigate is slow.
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${API}/auth/frigate`, {
      method: 'POST',
      credentials: 'include',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as FrigateSsoResult;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
