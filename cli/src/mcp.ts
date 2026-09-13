#!/usr/bin/env bun
import { ctxFromEnv, ApiError } from './client';
import { ops, TOOL_DESCRIPTIONS } from './commands';

const TOOL_PREFIX = 'sentinel_';

const toolName = (op: string): string => {
  if (op.startsWith('system_')) return `${TOOL_PREFIX}system_${op.slice('system_'.length)}`;
  if (op === 'audit_query') return `${TOOL_PREFIX}audit_query`;
  if (op === 'analytics_summary') return `${TOOL_PREFIX}analytics_summary`;
  if (op.startsWith('events_')) return `${TOOL_PREFIX}events_${op.slice('events_'.length)}`;
  if (op.startsWith('faces_')) return `${TOOL_PREFIX}faces_${op.slice('faces_'.length)}`;
  if (op.startsWith('cameras_')) return `${TOOL_PREFIX}cameras_${op.slice('cameras_'.length)}`;
  if (op.startsWith('zones_')) return `${TOOL_PREFIX}zones_${op.slice('zones_'.length)}`;
  if (op.startsWith('rules_')) return `${TOOL_PREFIX}rules_${op.slice('rules_'.length)}`;
  if (op.startsWith('channels_')) return `${TOOL_PREFIX}channels_${op.slice('channels_'.length)}`;
  if (op.startsWith('users_')) return `${TOOL_PREFIX}users_${op.slice('users_'.length)}`;
  if (op.startsWith('sites_')) return `${TOOL_PREFIX}sites_${op.slice('sites_'.length)}`;
  return `${TOOL_PREFIX}${op}`;
};

const opByTool = (): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const op of Object.keys(ops)) out[toolName(op)] = op;
  return out;
};

const TOOLS = opByTool();

interface RpcMsg {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: { name?: string; arguments?: Record<string, unknown> };
}

const respond = (id: string | number | null | undefined, result: unknown): void => {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: id ?? null, result })}\n`);
};

const fail = (id: string | number | null | undefined, code: number, message: string, data?: unknown): void => {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: id ?? null, error: { code, message, data } })}\n`);
};

export function toolDefs(): Array<{ name: string; description: string }> {
  return Object.entries(TOOLS).map(([tool, op]) => ({ name: tool, description: TOOL_DESCRIPTIONS[op] ?? op }));
}

export async function callTool(tool: string, args: Record<string, unknown>): Promise<unknown> {
  const op = TOOLS[tool];
  if (!op) throw new Error(`unknown tool: ${tool}`);
  const strArgs: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(args ?? {})) {
    if (k === 'site_id' || k === 'confirm') continue;
    strArgs[k] = v === undefined || v === null ? undefined : String(v);
  }
  if (args.confirm !== true && ['cameras_delete', 'zones_delete', 'rules_delete', 'rules_disable', 'faces_delete', 'faces_reject', 'users_delete', 'users_reset_mfa', 'users_remove_member'].includes(op)) {
    throw new Error('refused: write tool requires confirm: true');
  }
  const ctx = ctxFromEnv({ site: typeof args.site_id === 'string' ? args.site_id : undefined });
  return ops[op](ctx, strArgs);
}

async function loop(): Promise<void> {
  let buf = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    buf += chunk;
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      let msg: RpcMsg;
      try {
        msg = JSON.parse(line) as RpcMsg;
      } catch {
        continue;
      }
      if (msg.method === 'initialize') {
        respond(msg.id, { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'sentinel-mcp', version: '0.1.0' } });
      } else if (msg.method === 'tools/list') {
        respond(msg.id, { tools: toolDefs().map((t) => ({ name: t.name, description: t.description, inputSchema: { type: 'object', properties: { site_id: { type: 'string' }, confirm: { type: 'boolean' } }, required: ['site_id'] } })) });
      } else if (msg.method === 'tools/call') {
        try {
          const result = await callTool(msg.params?.name ?? '', msg.params?.arguments ?? {});
          respond(msg.id, { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] });
        } catch (err) {
          if (err instanceof ApiError && err.status === 403) fail(msg.id, -32003, `site_forbidden: ${JSON.stringify(err.body)}`);
          else fail(msg.id, -32603, (err as Error).message);
        }
      } else if (msg.method === 'notifications/initialized' || (msg.method ?? '').startsWith('notifications/')) {
        continue;
      } else {
        fail(msg.id, -32601, `unknown method: ${msg.method}`);
      }
    }
  }
}

if (import.meta.main) {
  await loop();
}
