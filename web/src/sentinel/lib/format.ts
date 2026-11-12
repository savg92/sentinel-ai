import type { en } from './locales/en';

export type Dict = Record<keyof typeof en, string>;

export function t(_locale: string, dict: Partial<Dict>, fallback: Dict, key: keyof Dict, vars?: Record<string, string | number>): string {
  const template = dict[key] ?? fallback[key] ?? key;
  if (!vars) return template;
  return Object.entries(vars).reduce((s, [k, v]) => s.split(`{${k}}`).join(String(v)), template);
}

export function formatDate(locale: string, iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(d);
  } catch {
    return iso;
  }
}

export function formatNumber(locale: string, n: number): string {
  try {
    return new Intl.NumberFormat(locale).format(n);
  } catch {
    return String(n);
  }
}
