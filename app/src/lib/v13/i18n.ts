/**
 * Melody Studio v1.3 — React Native i18n.
 *
 * The six dictionaries are the same JSON files the web build serves from
 * `web/public/lang/`, copied into `src/lib/v13/lang/` so they are bundled
 * statically: React Native has no `fetch('/lang/x.json')` origin and the app
 * must work fully offline. Lookup is synchronous — no loading state, no
 * failed-fetch fallback path.
 *
 * The active language lives in the v1.3 store (`prefs.lang`), so switching it
 * re-renders every screen through `useI18n()`.
 */
import { patchV13Prefs, subscribeV13, useV13Store } from '@/state/v13-store';
import type { V13Prefs } from '@/types/v13';

import en from './lang/en.json';
import ja from './lang/ja.json';
import nan from './lang/nan.json';
import th from './lang/th.json';
import yue from './lang/yue.json';
import zh from './lang/zh.json';

export const SUPPORTED_LANGS = ['th', 'en', 'zh', 'yue', 'nan', 'ja'] as const;
export type Lang = (typeof SUPPORTED_LANGS)[number];
export type Dict = Record<string, string>;

export const LANG_LABELS: Record<Lang, { label: string; short: string }> = {
  th: { label: 'ไทย (TH)', short: 'ไทย' },
  en: { label: 'English (EN)', short: 'EN' },
  zh: { label: '中文 简体 (ZH)', short: '中文' },
  yue: { label: '粵語 (YUE)', short: '粵語' },
  nan: { label: '閩南語 (NAN)', short: '閩南' },
  ja: { label: '日本語 (JA)', short: '日本語' },
};

export const DEFAULT_LANG: Lang = 'th';

const DICTS: Record<Lang, Dict> = {
  th: th as Dict,
  en: en as Dict,
  zh: zh as Dict,
  yue: yue as Dict,
  nan: nan as Dict,
  ja: ja as Dict,
};

/**
 * Home-screen strings that the shared dictionaries do not carry (the web Home
 * reused Studio labels). Kept here so every language still reads natively
 * instead of falling back to English.
 */
const EXTRA: Record<Lang, Dict> = {
  th: {
    homeQuickStart: 'เริ่มต้นเร็ว',
    homeImportAudio: 'นำเข้าเสียง',
    homeRecord: 'อัดเสียง',
    homeYouTube: 'YouTube',
    homeBlankScore: 'โน้ตเปล่า',
    homeProjects: 'โปรเจกต์ในเครื่อง',
    homeNoProjects: 'ยังไม่มีโปรเจกต์ — เริ่มจากปุ่มด้านบนได้เลย',
    homeUpdated: 'แก้ไขล่าสุด',
    homeProjectCount: 'โปรเจกต์',
    homeEmptyHint: 'สร้างโปรเจกต์แรกเพื่อเริ่มเขียนโน้ตพิณ',
    homeActive: 'กำลังแก้ไข',
    homeDeleteTitle: 'ลบโปรเจกต์นี้?',
    homeDeleteBody: 'โปรเจกต์และโน้ตทั้งหมดจะถูกลบอย่างถาวร กู้คืนไม่ได้',
    homeLangLabel: 'ภาษา',
    btnDelete: 'ลบ',
  },
  en: {
    homeQuickStart: 'Quick start',
    homeImportAudio: 'Import Audio',
    homeRecord: 'Record',
    homeYouTube: 'YouTube',
    homeBlankScore: 'Blank Score',
    homeProjects: 'Local projects',
    homeNoProjects: 'No projects yet — start with a quick action above',
    homeUpdated: 'Updated',
    homeProjectCount: 'projects',
    homeEmptyHint: 'Create your first project to start writing Phin notation',
    homeActive: 'Editing',
    homeDeleteTitle: 'Delete this project?',
    homeDeleteBody: 'The project and all of its notes are removed permanently. This cannot be undone.',
    homeLangLabel: 'Language',
    btnDelete: 'Delete',
  },
  zh: {
    homeQuickStart: '快速开始',
    homeImportAudio: '导入音频',
    homeRecord: '录音',
    homeYouTube: 'YouTube',
    homeBlankScore: '空白乐谱',
    homeProjects: '本地项目',
    homeNoProjects: '还没有项目 — 用上面的按钮开始吧',
    homeUpdated: '最近更新',
    homeProjectCount: '个项目',
    homeEmptyHint: '创建第一个项目，开始写琴谱',
    homeActive: '正在编辑',
    homeDeleteTitle: '删除这个项目？',
    homeDeleteBody: '项目及其所有音符将被永久删除，无法恢复。',
    homeLangLabel: '语言',
    btnDelete: '删除',
  },
  yue: {
    homeQuickStart: '快速開始',
    homeImportAudio: '匯入音訊',
    homeRecord: '錄音',
    homeYouTube: 'YouTube',
    homeBlankScore: '空白樂譜',
    homeProjects: '本機項目',
    homeNoProjects: '仲未有項目 — 用上面嘅按鈕開始',
    homeUpdated: '最近更新',
    homeProjectCount: '個項目',
    homeEmptyHint: '建立第一個項目，開始寫琴譜',
    homeActive: '正在編輯',
    homeDeleteTitle: '刪除呢個項目？',
    homeDeleteBody: '項目同所有音符會被永久刪除，無法復原。',
    homeLangLabel: '語言',
    btnDelete: '刪除',
  },
  nan: {
    homeQuickStart: '緊開始',
    homeImportAudio: '入音檔',
    homeRecord: '錄音',
    homeYouTube: 'YouTube',
    homeBlankScore: '空白樂譜',
    homeProjects: '本機項目',
    homeNoProjects: '猶未有項目 — 用頂面的鈕開始',
    homeUpdated: '上尾修改',
    homeProjectCount: '个項目',
    homeEmptyHint: '建立頭一个項目，開始寫琴譜',
    homeActive: '當咧編輯',
    homeDeleteTitle: '欲刪除這个項目？',
    homeDeleteBody: '項目佮所有音符會永久刪除，無法回復。',
  },
  ja: {
    homeQuickStart: 'クイックスタート',
    homeImportAudio: '音声を取り込む',
    homeRecord: '録音',
    homeYouTube: 'YouTube',
    homeBlankScore: '白紙の譜面',
    homeProjects: 'ローカルプロジェクト',
    homeNoProjects: 'プロジェクトがありません — 上のボタンから始めましょう',
    homeUpdated: '最終更新',
    homeProjectCount: '件',
    homeEmptyHint: '最初のプロジェクトを作成して、ピンの譜面を書き始めましょう',
    homeActive: '編集中',
    homeDeleteTitle: 'このプロジェクトを削除しますか？',
    homeDeleteBody: 'プロジェクトとすべての音符が完全に削除されます。元に戻せません。',
  },
};

export function isLang(value: unknown): value is Lang {
  return typeof value === 'string' && (SUPPORTED_LANGS as readonly string[]).includes(value);
}

/** Raw dictionary for a language (shared JSON merged under the Home extras). */
export function dictFor(lang: Lang): Dict {
  return DICTS[lang] ?? DICTS[DEFAULT_LANG];
}

/**
 * Translate `key` into `lang`. `fallback` wins when the dictionary has no
 * entry, so callers never render a raw key.
 */
export function translate(lang: Lang, key: string, fallback?: string): string {
  const base = dictFor(lang)[key];
  if (typeof base === 'string' && base) return base;
  const extra = EXTRA[lang]?.[key];
  if (typeof extra === 'string' && extra) return extra;
  const shared = DICTS[DEFAULT_LANG][key];
  if (typeof shared === 'string' && shared) return shared;
  return fallback ?? key;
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
  t: (key: string, fallback?: string) => string;
  /** Switch language (persisted in the store). */
  setLang: (lang: string | Lang) => Lang;
  label: { label: string; short: string };
}

/** Hook used by screens: `const { t } = useI18n()`. */
export function useI18n(): I18n {
  const lang = useLang();
  return {
    lang,
    t: (key: string, fallback?: string) => translate(lang, key, fallback),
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
