import { AsyncLocalStorage } from 'async_hooks';
import { randomUUID } from 'crypto';
import type { NextFunction, Request, Response } from 'express';

const store = new AsyncLocalStorage<{ id: string }>();

/** Current request's correlation id, or undefined outside HTTP context. */
export function correlationId(): string | undefined {
  return store.getStore()?.id;
}

export function correlationMiddleware(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers['x-request-id'];
  const id = (Array.isArray(header) ? header[0] : header) || randomUUID();
  res.setHeader('X-Request-Id', id);
  store.run({ id }, () => next());
}
