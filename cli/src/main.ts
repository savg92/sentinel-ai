#!/usr/bin/env bun
import { ApiError, ctxFromEnv } from './client';
import { cliIndex, ops, DESTRUCTIVE } from './commands';

export interface Parsed {
  words: string[];
  flags: Record<string, string | boolean>;
}

export function parseArgv(argv: string[]): Parsed {
  const words: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const t = argv[i];
    if (t.startsWith('--')) {
      const eq = t.indexOf('=');
      if (eq >= 0) {
        flags[t.slice(2, eq)] = t.slice(eq + 1);
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        flags[t.slice(2)] = argv[i + 1];
        i += 1;
      } else {
        flags[t.slice(2)] = true;
      }
    } else {
      words.push(t);
    }
  }
  return { words, flags };
}

export function renderTable(value: unknown): string {
  const rows = Array.isArray(value) ? value : [value];
  if (rows.length === 0) return '(empty)';
  const cols = [...new Set(rows.flatMap((r) => (r && typeof r === 'object' ? Object.keys(r as Record<string, unknown>) : ['value'])))];
  const cells = rows.map((r) =>
    cols.map((c) => {
      const v = r && typeof r === 'object' ? (r as Record<string, unknown>)[c] : r;
      const s = typeof v === 'object' ? JSON.stringify(v) : String(v ?? '');
      return s.length > 60 ? `${s.slice(0, 57)}...` : s;
    }),
  );
  const widths = cols.map((c, i) => Math.max(c.length, ...cells.map((row) => row[i].length)));
  const line = (cs: string[]) => cs.map((c, i) => c.padEnd(widths[i])).join('  ');
  return [line(cols), ...cells.map(line)].join('\n');
}

const HELP = `sentinel — Sentinel AI operator CLI (docs/11-agent-interface.md)

Usage: sentinel [--site <id>] [--format json|table] [--token <jwt>] [--confirm] <group> <op> [--key value ...]

Groups: events, faces, cameras, zones, rules, channels
Ops:    health, hardware-profile, storage-estimate --camera <id>, audit-log, analytics summary
Destructive ops (cameras/zones/rules/faces delete, faces reject) require --confirm.
Exit codes: 0 success, 1 runtime/API error, 2 usage error, 3 forbidden (403 site_forbidden), 4 rate-limited (429).`;

export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const { words, flags } = parseArgv(argv);
  if (flags.help || flags.h || words.length === 0) {
    console.log(HELP);
    return words.length === 0 && !flags.help && !flags.h ? 2 : 0;
  }
  const format = String(flags.format ?? 'json');
  if (format !== 'json' && format !== 'table') {
    console.error('usage error: --format must be json|table');
    return 2;
  }
  const key2 = words.slice(0, 2).join(' ');
  const opKey = cliIndex[key2] ?? cliIndex[words[0]];
  if (!opKey || !ops[opKey]) {
    console.error(`usage error: unknown command "${key2}" (try --help)`);
    return 2;
  }
  if (DESTRUCTIVE.has(opKey) && !flags.confirm) {
    console.error(`usage error: ${key2} is destructive — re-run with --confirm`);
    return 2;
  }
  let ctx;
  try {
    ctx = ctxFromEnv({ token: typeof flags.token === 'string' ? flags.token : undefined, site: typeof flags.site === 'string' ? flags.site : undefined });
  } catch (err) {
    console.error(`usage error: ${(err as Error).message}`);
    return 2;
  }
  const args: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(flags)) {
    if (['site', 'format', 'token', 'confirm', 'help', 'h'].includes(k)) continue;
    args[k] = typeof v === 'string' ? v : undefined;
  }
  for (let i = 2; i < words.length; i += 1) args[`arg${i - 1}`] = words[i];
  if (words.length > 2) args.id ??= words[2];
  try {
    const out = await ops[opKey](ctx, args);
    console.log(format === 'table' ? renderTable(out) : JSON.stringify(out, null, 2));
    void env;
    return 0;
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 403) {
        console.error(`forbidden: ${JSON.stringify(err.body)}`);
        return 3;
      }
      if (err.status === 429) {
        console.error(`rate-limited (429): back off and retry — ${JSON.stringify(err.body)}`);
        return 4;
      }
      console.error(`api error ${err.status}: ${JSON.stringify(err.body)}`);
      return 1;
    }
    console.error(`error: ${(err as Error).message}`);
    return 1;
  }
}

if (import.meta.main) {
  const code = await main(process.argv.slice(2), process.env);
  process.exit(code);
}
