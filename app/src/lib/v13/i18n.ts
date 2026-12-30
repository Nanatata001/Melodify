/**
 * Melody Studio v1.3 — React Native i18n.
 *
 * The six dictionaries started from the web app and include native screens.
 * They live in `src/lib/v13/lang/` and are bundled
 * statically: React Native has no `fetch('/lang/x.json')` origin and the app
 * must work fully offline. Lookup is synchronous — no loading state, no
 * failed-fetch fallback path.
 *
 * The active language lives in the v1.3 store (`prefs.lang`), so switching it
 * re-renders every screen through `useI18n()`.
 */
import { useCallback } from 'react';

import { getV13State, patchV13Prefs, subscribeV13, useV13Store } from '@/state/v13-store';
import type { V13Prefs } from '@/types/v13';

import { DEFAULT_LANG, isLang, LANG_LABELS, SUPPORTED_LANGS, translate, type Lang } from './dictionaries';

export * from './dictionaries';

/** Language codes browsers do not format dates for. */
export const DATE_LOCALE: Record<string, string> = { yue: 'zh-HK', nan: 'zh-TW' };

export const currentText: I18n['t'] = (key, options) => format(getV13State().prefs.lang, key, options);

function format(lang: Lang, key: string, options?: Parameters<I18n['t']>[1]): string {
  const text = translate(lang, key, typeof options === 'string' ? options : undefined);
  return options && typeof options === 'object'
    ? text.replace(/\{(\w+)\}/g, (placeholder, name: string) => String(options[name] ?? placeholder))
    : text;
}

/** Set the app language through the store so every screen re-renders. */
export function setLang(lang: string | Lang): Lang {
  const next: Lang = isLang(lang) ? lang : DEFAULT_LANG;
  patchV13Prefs({ lang: next });
  return next;
}

/** Current language from the store (`prefs.lang`, Thai by default). */
export function useLang(): Lang {
  return useV13Store((s) => (isLang(s.prefs.lang) ? s.prefs.lang : DEFAULT_LANG));
}

export interface I18n {
  lang: Lang;
  /** Translate a key for the active language. */
  t: (key: string, options?: string | Record<string, string | number>) => string;
  /** Switch language (persisted in the store). */
  setLang: (lang: string | Lang) => Lang;
  label: { label: string; short: string };
}

/** Hook used by screens: `const { t } = useI18n()`. */
export function useI18n(): I18n {
  const lang = useLang();
  const t = useCallback<I18n['t']>((key, options) => format(lang, key, options), [lang]);
  return {
    lang,
    t,
    setLang,
    label: LANG_LABELS[lang],
  };
}

/** Language picker options for the Settings / Home switcher. */
export const LANG_OPTIONS = SUPPORTED_LANGS.map((code) => ({
  code,
  ...LANG_LABELS[code],
}));

/** `prefs.lang` is typed as the same union; this keeps the casts honest. */
export type StoreLang = V13Prefs['lang'];

/* Re-exported so callers that only need a subscription do not import the store. */
export { subscribeV13 };
