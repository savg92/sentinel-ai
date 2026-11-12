import { api } from './api';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Typed JSON wrapper around the low-level `api()` fetch (auth/refresh/site headers). */
export async function apiJson<T>(path: string, init: RequestInit = {}, opts: { siteId?: string } = {}): Promise<T> {
  const res = await api(path, init, opts);
  if (!res.ok) {
    let message = `failed (${res.status})`;
    try {
      const body = (await res.clone().json()) as { message?: string | string[]; error?: string };
      if (typeof body?.message === 'string') message = body.message;
      else if (Array.isArray(body?.message)) message = body.message.join('; ');
      else if (typeof body?.error === 'string') message = body.error;
    } catch {
      /* keep status fallback */
    }
    throw new ApiError(res.status, message);
  }
  // 204 No Content (DELETE) has no body.
  if (res.status === 204) return undefined as T;
  try {
    return (await res.json()) as T;
  } catch {
    return undefined as T;
  }
}

/** Lenient list fetch: non-OK / malformed payloads resolve to [] instead of throwing. */
export async function apiList<T>(path: string, opts: { siteId?: string } = {}): Promise<T[]> {
  try {
    const data = await apiJson<T[] | T>(path, {}, opts);
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}
