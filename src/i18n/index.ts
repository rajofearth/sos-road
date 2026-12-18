import { I18n } from 'i18n-js';
import en from './en';
import hi from './hi';
import mr from './mr';
import type { Lang } from '../types';

function normalizePlaceholders(
  source: Record<string, string>
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    out[key] =
      typeof value === 'string'
        ? value.replace(/\{(\w+)\}/g, '{{$1}}')
        : String(value);
  }
  return out;
}

const i18n = new I18n({
  en: normalizePlaceholders(en),
  hi: normalizePlaceholders(hi),
  mr: normalizePlaceholders(mr),
});
i18n.defaultLocale = 'en';
i18n.enableFallback = true;
i18n.locale = 'en';

export function setLang(lang: Lang): void {
  i18n.locale = lang;
}

export function currentLang(): Lang {
  return (i18n.locale as Lang) || 'en';
}

export function t(key: string, options?: Record<string, unknown>): string {
  return i18n.t(key, options);
}

export const LANGS: { code: Lang; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'mr', label: 'मराठी' },
];
