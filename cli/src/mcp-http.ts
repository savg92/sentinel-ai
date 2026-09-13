#!/usr/bin/env bun
import { ctxFromEnv, ApiError } from './client';
import { ops, TOOL_DESCRIPTIONS } from './commands';

const VERSION = '0.1.0';

const toolName = (op: string): string => {
  if (op.startsWith('system_')) return `sentinel_system_${op.slice('system_'.length)}`;
  if (op === 'audit_query') return 'sentinel_audit_query';
  if (op === 'analytics_summary') return 'sentinel_analytics_summary';
  const i = op.indexOf('_');
  return `sentinel_${op.slice(0, i)}_${op.slice(i + 1)}`;
};

const TOOLS: Record<string, string> = Object.fromEntries(Object.keys(ops).map((op) => [toolName(op), op]));
const WRITE_OPS = new Set(['cameras_delete', 'zones_delete', 'rules_delete', 'rules_disable', 'faces_delete', 'faces_reject', 'users_delete', 'users_reset_mfa', 'users_remove_member']);

const bearerOf = (req: Request): string | null => {
  const h = req.headers.get('authorization') ?? '';
  const [, token] = h.split(' ');
  return token || null;
};

async function handleRpc(msg: { id?: string | number | null; method?: string; params?: { name?: string; arguments?: Record<string, unknown> } }): Promise<Record<string, unknown>> {
  const id = msg.id ?? null;
  if (msg.method === 'initialize') {
    return { jsonrpc: '2.0', id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'sentinel-mcp-http', version: VERSION } } };
  }
  if (msg.method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: Object.entries(TOOLS).map(([tool, op]) => ({
          name: tool,
          description: TOOL_DESCRIPTIONS[op] ?? op,
          inputSchema: { type: 'object', properties: { site_id: { type: 'string' }, confirm: { type: 'boolean' } }, required: ['site_id'] },
        })),
      },
    };
  }
  if (msg.method === 'tools/call') {
    const tool = msg.params?.name ?? '';
    const args = msg.params?.arguments ?? {};
    const op = TOOLS[tool];
    if (!op) return { jsonrpc: '2.0', id, error: { code: -32602, message: `unknown tool: ${tool}` } };
    try {
      const strArgs: Record<string, string | undefined> = {};
      for (const [k, v] of Object.entries(args)) {
        if (k === 'site_id' || k === 'confirm' || k === 'token') continue;
        strArgs[k] = v === undefined || v === null ? undefined : String(v);
      }
      if (WRITE_OPS.has(op) && args.confirm !== true) {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: 'refused: write tool requires confirm: true' } };
      }
      const ctx = ctxFromEnv({
        token: typeof args.token === 'string' ? args.token : undefined,
        site: typeof args.site_id === 'string' ? args.site_id : undefined,
      });
      const result = await ops[op](ctx, strArgs);
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] } };
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        return { jsonrpc: '2.0', id, error: { code: -32003, message: `site_forbidden: ${JSON.stringify(err.body)}` } };
      }
      return { jsonrpc: '2.0', id, error: { code: -32603, message: (err as Error).message } };
    }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `unknown method: ${msg.method}` } };
}

export function createHandler(checkToken: (token: string | null) => boolean) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'GET' && new URL(req.url).pathname === '/healthz') {
      return Response.json({ ok: true, transport: 'streamable-http', version: VERSION });
    }
    if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
    if (!checkToken(bearerOf(req))) return new Response('unauthorized', { status: 401 });
    let msg: { id?: string | number | null; method?: string; params?: { name?: string; arguments?: Record<string, unknown> } };
    try {
      msg = (await req.json()) as typeof msg;
    } catch {
      return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } });
    }
    return Response.json(await handleRpc(msg));
  };
}

if (import.meta.main) {
  const port = Number(process.env.SENTINEL_MCP_PORT ?? 8099);
  const expected = process.env.SENTINEL_TOKEN ?? '';
  const handler = createHandler((t) => !!expected && t === expected);
  Bun.serve({ port, fetch: handler });
  console.log(`sentinel-mcp-http on :${port} (Bearer SENTINEL_TOKEN required)`);
}
