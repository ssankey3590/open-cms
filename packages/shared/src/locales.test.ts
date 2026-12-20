import { describe, expect, it } from 'vitest';
import { validateSchema, type FieldDef } from './fields';
import { fallbackChain, keepTranslated, localizedValues, translationCoverage, validateLocales, type Locale } from './locales';

const locales: Locale[] = [
  { code: 'en-us', name: 'English' },
  { code: 'fr-fr', name: 'French' },
  { code: 'fr-ca', name: 'Canadian French', fallback: 'fr-fr' },
];

describe('locale settings', () => {
  it('need a listed default, valid codes and fallbacks that end at the default', () => {
    expect(validateLocales(locales, 'en-us')).toEqual([]);
    expect(validateLocales(locales, 'de-de')).toEqual(['The default locale "de-de" must be in the list']);
    expect(validateLocales([...locales, { code: 'French!', name: 'x' }], 'en-us')).toEqual(['"French!" isn\'t a locale code (use e.g. fr-fr)']);
    expect(validateLocales([{ code: 'en-us', name: 'English' }, { code: 'aa-aa', name: 'A', fallback: 'bb-bb' }, { code: 'bb-bb', name: 'B', fallback: 'aa-aa' }], 'en-us'))
      .toEqual(['"aa-aa" is part of a fallback loop', '"bb-bb" is part of a fallback loop']);
    expect(validateLocales([{ code: 'en-us', name: 'English', fallback: 'fr-fr' }, { code: 'fr-fr', name: 'French' }], 'en-us'))
      .toEqual(['The default locale can\'t fall back to another']);
  });

  it('fall back step by step to the default', () => {
    expect(fallbackChain(locales, 'en-us', 'fr-ca')).toEqual(['fr-ca', 'fr-fr', 'en-us']);
    expect(fallbackChain(locales, 'en-us', 'en-us')).toEqual(['en-us']);
  });
});

describe('translated values', () => {
  const schema: FieldDef[] = [
    { uid: 'title', displayName: 'Title', type: 'text', required: true, localized: true },
    { uid: 'summary', displayName: 'Summary', type: 'multiline', localized: true },
    { uid: 'price', displayName: 'Price', type: 'number' },
  ];
  const fields = { title: 'Hello', summary: 'A summary', price: 5 };
  const translations = { 'fr-fr': { title: 'Bonjour', summary: 'Un résumé' }, 'fr-ca': { title: 'Allô', price: 99 } };

  it('come from the first locale in the chain that has them; untranslatable fields are shared', () => {
    expect(localizedValues(schema, fields, translations, ['fr-ca', 'fr-fr', 'en-us'])).toEqual({ title: 'Allô', summary: 'Un résumé', price: 5 });
    expect(localizedValues(schema, fields, translations, ['en-us'])).toEqual(fields);
    expect(localizedValues(schema, fields, { 'fr-fr': { title: '' } }, ['fr-fr', 'en-us']).title).toBe('Hello');
  });

  it('keep only filled-in translatable fields', () => {
    expect(keepTranslated(schema, { title: 'Bonjour', summary: '', price: 1 })).toEqual({ title: 'Bonjour' });
  });

  it('are only set on top-level fields', () => {
    const nested: FieldDef[] = [{ uid: 'g', displayName: 'G', type: 'group', fields: [{ uid: 'x', displayName: 'X', type: 'text', localized: true }] }];
    expect(validateSchema(nested).issues[0]!.message).toMatch(/Only top-level fields can be translatable/);
  });

  it('computes per-locale translation coverage and published environments', () => {
    const summary = translationCoverage(
      schema,
      locales,
      'en-us',
      { 'fr-fr': { title: 'Bonjour', summary: 'Un résumé' }, 'fr-ca': { title: 'Allô' } },
      { production: ['en-us', 'fr-fr'], staging: ['fr-fr', 'fr-ca'] },
    );
    expect(summary).toEqual([
      { locale: 'fr-fr', status: 'complete', filled: 2, total: 2, publishedIn: ['production', 'staging'] },
      { locale: 'fr-ca', status: 'partial', filled: 1, total: 2, publishedIn: ['staging'] },
    ]);

    const emptySummary = translationCoverage(schema, locales, 'en-us', undefined);
    expect(emptySummary).toEqual([
      { locale: 'fr-fr', status: 'missing', filled: 0, total: 2, publishedIn: [] },
      { locale: 'fr-ca', status: 'missing', filled: 0, total: 2, publishedIn: [] },
    ]);
  });
});
