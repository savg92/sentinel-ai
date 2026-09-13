export interface Ctx {
  base: string;
  token: string;
  site?: string;
}

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, body: unknown) {
    super(`api ${status}`);
    this.status = status;
    this.body = body;
  }
}

export function ctxFromEnv(overrides: { base?: string; token?: string; site?: string } = {}): Ctx {
  const base = overrides.base ?? process.env.SENTINEL_API_URL ?? 'http://localhost:3000/api/v1';
  const token = overrides.token ?? process.env.SENTINEL_TOKEN ?? '';
  if (!token) throw new Error('missing token: pass --token or set SENTINEL_TOKEN (07-security.md §2.2 JWT access token)');
  return { base, token, site: overrides.site ?? process.env.SENTINEL_SITE ?? undefined };
}

export async function req(ctx: Ctx, method: string, path: string, body?: unknown, form?: FormData): Promise<unknown> {
  const headers: Record<string, string> = { Authorization: `Bearer ${ctx.token}` };
  if (!form) headers['Content-Type'] = 'application/json';
  if (ctx.site) headers['X-Site-ID'] = ctx.site;
  const res = await fetch(`${ctx.base}${path}`, {
    method,
    headers,
    body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  if (!res.ok) throw new ApiError(res.status, parsed);
  return parsed;
}

export function q(params: Record<string, string | number | undefined>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}
