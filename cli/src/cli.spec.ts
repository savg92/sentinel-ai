import { describe, expect, test } from 'bun:test';
import { parseArgv, renderTable } from './main';
import { cliIndex, ops, TOOL_DESCRIPTIONS } from './commands';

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
