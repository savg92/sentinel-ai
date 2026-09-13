export const LOCALES = ['en', 'es', 'de'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';
const STORE_KEY = 'sentinel-locale';

export function detectLocale(): Locale {
  try {
    const stored = localStorage.getItem(STORE_KEY);
    if (stored === 'es' || stored === 'de' || stored === 'en') return stored;
  } catch {
    /* storage unavailable — fall through to browser detection */
  }
  const nav = typeof navigator !== 'undefined' ? navigator.language.slice(0, 2).toLowerCase() : 'en';
  if (nav === 'es' || nav === 'de') return nav;
  return DEFAULT_LOCALE;
}

export function persistLocale(locale: Locale): void {
  try {
    localStorage.setItem(STORE_KEY, locale);
  } catch {
    /* private mode — locale still applies for the session */
  }
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
}
