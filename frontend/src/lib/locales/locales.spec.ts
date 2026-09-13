import { describe, expect, test } from 'bun:test';
import { en } from './en';
import { es } from './es';
import { de } from './de';

const PLACEHOLDERS = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('locale catalogs (09-testing.md §2.3)', () => {
  const keys = Object.keys(en);

  test('ES and DE cover every EN key (EN fallback never triggers for shipped locales)', () => {
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) {
      expect(es[k as keyof typeof es], `es missing: ${k}`).toBeDefined();
      expect(de[k as keyof typeof de], `de missing: ${k}`).toBeDefined();
    }
  });

  test('no blank translations', () => {
    for (const [name, dict] of [['es', es], ['de', de]] as const) {
      for (const k of keys) {
        const v = (dict as Record<string, string>)[k];
        expect(v?.trim().length ?? 0, `${name}.${k} blank`).toBeGreaterThan(0);
      }
    }
  });

  test('interpolation placeholders match EN exactly', () => {
    for (const [name, dict] of [['es', es], ['de', de]] as const) {
      for (const k of keys) {
        expect(PLACEHOLDERS((dict as Record<string, string>)[k]), `${name}.${k} placeholders`).toEqual(PLACEHOLDERS(en[k as keyof typeof en]));
      }
    }
  });
});
