'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { detectLocale, persistLocale, type Locale } from '../lib/i18n';
import { t } from '../lib/format';
import { en } from '../lib/locales/en';
import { es } from '../lib/locales/es';
import { de } from '../lib/locales/de';
import type { Dict } from '../lib/format';

const DICTS: Record<Locale, Partial<Dict>> = { en: {}, es, de };

interface LocaleCtx {
  locale: Locale;
  setLocale: (l: Locale) => void;
  tr: (key: keyof Dict, vars?: Record<string, string | number>) => string;
}

const Ctx = createContext<LocaleCtx>({ locale: 'en', setLocale: () => undefined, tr: (k) => String(k) });

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>('en');
  useEffect(() => {
    const initial = detectLocale();
    setLocaleState(initial);
    persistLocale(initial);
  }, []);
  const setLocale = (l: Locale) => {
    setLocaleState(l);
    persistLocale(l);
  };
  const tr = (key: keyof Dict, vars?: Record<string, string | number>) => t(locale, DICTS[locale], en, key, vars);
  return <Ctx.Provider value={{ locale, setLocale, tr }}>{children}</Ctx.Provider>;
}

export function useLocale(): LocaleCtx {
  return useContext(Ctx);
}

export function LanguageSwitch() {
  const { locale, setLocale, tr } = useLocale();
  return (
    <label className="flex items-center gap-2 text-sm">
      {tr('locale.label')}{' '}
      <select
        value={locale}
        onChange={(e) => setLocale(e.target.value as Locale)}
        className="flex h-8 rounded-md border border-border bg-transparent px-2 text-xs shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <option value="en">EN</option>
        <option value="es">ES</option>
        <option value="de">DE</option>
      </select>
    </label>
  );
}
