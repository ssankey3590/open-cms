import { DEFAULT_LOCALE, fallbackChain, type Locale } from '@opencms/shared';
import type { ProjectDoc } from '../db/schema';
import { badRequest } from '../http/errors';

// A project's locales (projects created before localization have just the default).
export function projectLocales(p: Pick<ProjectDoc, 'locales' | 'defaultLocale'>): { locales: Locale[]; defaultLocale: string } {
  return p.locales?.length && p.defaultLocale ? { locales: p.locales, defaultLocale: p.defaultLocale } : { locales: [DEFAULT_LOCALE], defaultLocale: DEFAULT_LOCALE.code };
}

// 400 unless `code` is one of the project's locales.
export function requireLocale(p: Pick<ProjectDoc, 'locales' | 'defaultLocale'>, code: string): Locale {
  const locale = projectLocales(p).locales.find(l => l.code === code);
  if (!locale) throw badRequest(`This project has no locale "${code}"`, { code: 'unknown_locale' });
  return locale;
}

// The chain to read values in `code` from (see localizedValues).
export function chainFor(p: Pick<ProjectDoc, 'locales' | 'defaultLocale'>, code: string | undefined): string[] {
  const { locales, defaultLocale } = projectLocales(p);
  if (!code || code === defaultLocale) return [defaultLocale];
  requireLocale(p, code);
  return fallbackChain(locales, defaultLocale, code);
}
