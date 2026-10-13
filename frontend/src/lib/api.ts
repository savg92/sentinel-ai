const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000/api/v1';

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
