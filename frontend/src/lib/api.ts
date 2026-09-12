const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000/api/v1';

let accessToken = '';

export function setAccessToken(t: string) {
  accessToken = t;
}

export function getAccessToken(): string {
  return accessToken;
}

export async function api(path: string, init: RequestInit = {}) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}), ...(init.headers ?? {}) },
    credentials: 'include', // HttpOnly refresh cookie (07-security.md §2.2)
  });
  if (res.status === 401) {
    // Try refresh once, then retry.
    const r = await fetch(`${API}/auth/refresh`, { method: 'POST', credentials: 'include' });
    if (r.ok) {
      const body = (await r.json()) as { accessToken?: string };
      if (body.accessToken) setAccessToken(body.accessToken);
      return fetch(`${API}${path}`, {
        ...init,
        headers: { 'Content-Type': 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}), ...(init.headers ?? {}) },
        credentials: 'include',
      });
    }
  }
  return res;
}
