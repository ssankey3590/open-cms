// Localization (Phase 5). A project has locales, one of them the default; a locale may
// fall back to another (ending at the default). Fields flagged `localized` (top-level)
// are translated: an entry keeps the default locale's values in `fields` and each other
// locale's in `translations[code]`, holding only what has been translated. Translations
// are published with the entry.
import { isFilled } from './document';
import type { EntryValues } from './entries';
import type { FieldDef } from './fields';

export interface Locale {
  code: string;                 // e.g. 'en-us', 'fr-fr'; in delivery URLs (?locale=)
  name: string;
  fallback?: string;            // another locale's code; the default locale when unset
}

export type Translations = Record<string, EntryValues>;

export const LOCALE_CODE = /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$/;
export const MAX_LOCALES = 50;

export const DEFAULT_LOCALE: Locale = { code: 'en-us', name: 'English' };

// Problems with a project's locale settings (empty when fine).
export function validateLocales(locales: Locale[], defaultLocale: string): string[] {
  const issues: string[] = [];
  const codes = new Set<string>();
  if (locales.length > MAX_LOCALES) issues.push(`A project can have at most ${MAX_LOCALES} locales`);
  for (const l of locales) {
    if (!LOCALE_CODE.test(l.code)) issues.push(`"${l.code}" isn't a locale code (use e.g. fr-fr)`);
    if (codes.has(l.code)) issues.push(`"${l.code}" is listed twice`);
    if (!l.name.trim()) issues.push(`Give "${l.code}" a name`);
    codes.add(l.code);
  }
  if (!codes.has(defaultLocale)) issues.push(`The default locale "${defaultLocale}" must be in the list`);
  for (const l of locales) {
    if (!l.fallback) continue;
    if (l.code === defaultLocale) issues.push('The default locale can\'t fall back to another');
    else if (!codes.has(l.fallback)) issues.push(`"${l.code}" falls back to "${l.fallback}", which isn't in the list`);
    else if (fallbackChain(locales, defaultLocale, l.code).length === 0) issues.push(`"${l.code}" is part of a fallback loop`);
  }
  return issues;
}

// Where a locale's values come from, in order: itself, its fallbacks, then the
// default. Empty for a fallback loop.
export function fallbackChain(locales: Locale[], defaultLocale: string, code: string): string[] {
  const chain: string[] = [];
  let current: string | undefined = code;
  while (current && current !== defaultLocale) {
    if (chain.includes(current)) return [];
    chain.push(current);
    current = locales.find(l => l.code === current)?.fallback ?? defaultLocale;
  }
  return [...chain, defaultLocale];
}

export const translatableFields = (schema: FieldDef[]) => schema.filter(f => f.localized);

// An entry's values in a locale: each translatable field from the first locale in
// `chain` that has it translated, everything else from the default locale.
export function localizedValues(schema: FieldDef[], fields: EntryValues, translations: Translations | undefined, chain: string[]): EntryValues {
  const out: EntryValues = { ...fields };
  for (const f of translatableFields(schema)) {
    for (const code of chain.slice(0, -1)) {
      const v = translations?.[code]?.[f.uid];
      if (v !== undefined && isFilled(v)) { out[f.uid] = v; break; }
    }
  }
  return out;
}

// Only the translated values worth keeping: translatable fields that are filled in
// (an empty one falls back, so it isn't stored).
export function keepTranslated(schema: FieldDef[], values: EntryValues): EntryValues {
  return Object.fromEntries(translatableFields(schema).filter(f => values[f.uid] !== undefined && isFilled(values[f.uid])).map(f => [f.uid, values[f.uid]]));
}

export type LocaleTranslationStatus = 'missing' | 'partial' | 'complete';

export interface LocaleStatusSummary {
  locale: string;
  status: LocaleTranslationStatus;
  filled: number;
  total: number;
  publishedIn: string[];
}

// Per-locale translation coverage for every non-default locale: counts filled translatable
// top-level fields against total translatable fields, plus which environments publish it.
export function translationCoverage(
  schema: FieldDef[],
  locales: Locale[],
  defaultLocale: string,
  translations: Translations | undefined,
  publishedLocalesByEnv?: Record<string, string[]>,
): LocaleStatusSummary[] {
  const fields = translatableFields(schema);
  const total = fields.length;
  const envEntries = publishedLocalesByEnv ? Object.entries(publishedLocalesByEnv) : [];
  return locales
    .filter(l => l.code !== defaultLocale)
    .map(l => {
      const t = translations?.[l.code];
      let filled = 0;
      if (t) {
        for (const f of fields) {
          const v = t[f.uid];
          if (v !== undefined && isFilled(v)) filled++;
        }
      }
      const status: LocaleTranslationStatus = total === 0 || filled >= total ? 'complete' : filled === 0 ? 'missing' : 'partial';
      const publishedIn = envEntries.filter(([, codes]) => codes.includes(l.code)).map(([env]) => env);
      return { locale: l.code, status, filled, total, publishedIn };
    });
}
