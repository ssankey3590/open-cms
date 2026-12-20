import type { Document } from 'mongodb';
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

// 400 unless every code is one of the project's locales; returns deduplicated lowercase codes.
export function checkLocales(p: Pick<ProjectDoc, 'locales' | 'defaultLocale'>, codes: string[]): string[] {
  const unique = [...new Set(codes.map(c => c.toLowerCase()))];
  for (const c of unique) requireLocale(p, c);
  return unique;
}

// The chain to read values in `code` from (see localizedValues).
export function chainFor(p: Pick<ProjectDoc, 'locales' | 'defaultLocale'>, code: string | undefined): string[] {
  const { locales, defaultLocale } = projectLocales(p);
  if (!code || code === defaultLocale) return [defaultLocale];
  requireLocale(p, code);
  return fallbackChain(locales, defaultLocale, code);
}

// Resolves which locale chain can be served for a published entry whose `publishedLocales`
// may be restricted. Returns null when no allowed locale in `chain` is published (or in
// `strictLocale` mode, when the requested locale `chain[0]` itself isn't published).
export function resolvePublishedChain(
  publishedLocales: string[] | undefined,
  chain: string[],
  strictLocale = false,
): string[] | null {
  if (!publishedLocales) return chain;
  if (strictLocale) return publishedLocales.includes(chain[0]!) ? chain : null;
  const idx = chain.findIndex(code => publishedLocales.includes(code));
  return idx === -1 ? null : chain.slice(idx);
}

// Mongo filter ensuring a published entry is visible for `chain` (or `chain[0]` when strict).
export function publishedLocaleFilter(chain: string[], strictLocale = false): Document {
  const allowed = strictLocale ? [chain[0]!] : chain;
  return {
    $or: [
      { publishedLocales: { $exists: false } },
      { publishedLocales: { $in: allowed } },
    ],
  };
}
