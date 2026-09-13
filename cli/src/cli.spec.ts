import { describe, expect, test } from 'bun:test';
import { parseArgv, renderTable } from './main';
import { cliIndex, ops, TOOL_DESCRIPTIONS } from './commands';
import { createHandler } from './mcp-http';

describe('parseArgv', () => {
  test('splits words and --flags', () => {
    expect(parseArgv(['events', 'list', '--camera', 'c1', '--format', 'table', '--confirm'])).toEqual({
      words: ['events', 'list'],
      flags: { camera: 'c1', format: 'table', confirm: true },
    });
  });

  test('supports --key=value', () => {
    expect(parseArgv(['--site=abc'])).toEqual({ words: [], flags: { site: 'abc' } });
  });
});

describe('renderTable', () => {
  test('renders arrays with aligned columns', () => {
    const out = renderTable([{ a: 'x', b: 1 }, { a: 'yy', b: 22 }]);
    expect(out.split('\n')).toEqual(['a   b ', 'x   1 ', 'yy  22']);
  });

  test('handles empty lists', () => {
    expect(renderTable([])).toBe('(empty)');
  });
});

describe('command surface (ADR-010)', () => {
  test('every CLI phrase maps to an implemented op', () => {
    for (const op of Object.values(cliIndex)) expect(ops[op]).toBeDefined();
  });

  test('every op has an MCP tool description', () => {
    for (const op of Object.keys(ops)) expect(TOOL_DESCRIPTIONS[op]).toBeDefined();
  });

  test('destructive ops exist in the index', () => {
    for (const phrase of ['cameras delete', 'zones delete', 'rules delete', 'faces delete', 'faces reject']) {
      expect(cliIndex[phrase]).toBeDefined();
    }
  });
});

describe('mcp-http transport (ADR-010)', () => {
  const call = (body: unknown, token: string | null = 't') =>
    createHandler((t) => t === 't')(new Request('http://x/mcp', {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: JSON.stringify(body),
    })).then((r) => r.json() as Promise<Record<string, unknown>>);

  test('rejects missing bearer token', async () => {
    const res = await createHandler(() => false)(new Request('http://x/mcp', { method: 'POST', body: '{}' }));
    expect(res.status).toBe(401);
  });

  test('answers initialize and tools/list', async () => {
    const init = await call({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect((init.result as { serverInfo: { name: string } }).serverInfo.name).toBe('sentinel-mcp-http');
    const list = await call({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const tools = (list.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.some((t) => t.name === 'sentinel_events_search')).toBe(true);
    expect(tools.some((t) => t.name === 'sentinel_system_health')).toBe(true);
  });

  test('rejects unknown tools and methods', async () => {
    const bad = await call({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'sentinel_nope', arguments: {} } });
    expect(bad.error).toBeDefined();
    const meth = await call({ jsonrpc: '2.0', id: 4, method: 'bogus' });
    expect(meth.error).toBeDefined();
  });
});
