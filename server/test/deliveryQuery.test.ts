import { describe, expect, it } from 'vitest';
import type { FieldDef } from '@opencms/shared';
import { QueryError, buildFilter, parseOrder, parseWhere } from '../src/services/deliveryQuery';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'budget', displayName: 'Budget', type: 'number' },
  { uid: 'open', displayName: 'Open', type: 'boolean' },
  { uid: 'tags', displayName: 'Tags', type: 'text', multiple: true },
  { uid: 'owner', displayName: 'Owner', type: 'group', fields: [{ uid: 'name', displayName: 'Name', type: 'text' }] },
  { uid: 'events', displayName: 'Events', type: 'group', multiple: true, fields: [{ uid: 'from', displayName: 'From', type: 'text' }] },
];

const bad = (where: unknown) => {
  try { buildFilter(where, schema); } catch (e) { return e instanceof QueryError ? e.message : `unexpected ${e}`; }
  return 'accepted';
};

describe('buildFilter', () => {
  it('builds a Mongo filter on the published fields', () => {
    expect(buildFilter({ budget: { $gte: 10, $lt: 20 }, open: true, 'owner.name': 'Ada' }, schema)).toEqual({
      $and: [
        { 'fields.budget': { $gte: 10, $lt: 20 } },
        { 'fields.open': true },
        { 'fields.owner.name': 'Ada' },
      ],
    });
  });

  it('matches lists when any item matches', () => {
    expect(buildFilter({ tags: { $in: ['a', 'b'] } }, schema)).toEqual({ 'fields.tags': { $in: ['a', 'b'] } });
    expect(buildFilter({ 'events.from': 'User' }, schema)).toEqual({ 'fields.events.from': 'User' });
  });

  it('matches literal text, never a client regex', () => {
    expect(buildFilter({ title: { $contains: 'a.b(' } }, schema)).toEqual({ title: { $regex: 'a\\.b\\(', $options: 'i' } });
    expect(buildFilter({ title: { $startsWith: '^x' } }, schema)).toEqual({ title: { $regex: '^\\^x', $options: 'i' } });
    expect(bad({ title: { $regex: '(a+)+$' } })).toMatch(/Unknown operator "\$regex"/);
  });

  it('combines conditions with $and / $or', () => {
    expect(buildFilter({ $or: [{ budget: 1 }, { open: false }] }, schema)).toEqual({ $or: [{ 'fields.budget': 1 }, { 'fields.open': false }] });
  });

  it('refuses anything that could reach other data or run code', () => {
    expect(bad({ $where: 'sleep(1000)' })).toMatch(/isn't a field path/);
    expect(bad({ projectId: 'x' })).toMatch(/no field "projectId"|isn't a field path/);
    expect(bad({ 'fields.title': 'x' })).toMatch(/no field "fields.title"/);
    expect(bad({ budget: { $gt: { $function: {} } } })).toMatch(/needs a number/);
    expect(bad({ title: { $expr: 1 } })).toMatch(/Unknown operator/);
    expect(bad({ owner: 'x' })).toMatch(/is a group/);
  });

  it('checks values against the field type', () => {
    expect(bad({ budget: '5' })).toMatch(/needs a number/);
    expect(bad({ open: { $contains: 'x' } })).toMatch(/only works on text/);
    expect(bad({ budget: { $in: 'x' } })).toMatch(/needs a list/);
    expect(bad({ title: 'x'.repeat(201) })).toMatch(/at most 200 characters/);
  });

  it('limits the size of a query', () => {
    let deep: object = { title: 'x' };
    for (let i = 0; i < 5; i++) deep = { $and: [deep] };
    expect(bad(deep)).toMatch(/nested at most/);
    expect(bad({ $and: Array.from({ length: 60 }, (_, i) => ({ budget: i })) })).toMatch(/at most 50 conditions/);
  });

  it('treats empty text as not filled in for $exists', () => {
    expect(buildFilter({ title: { $exists: false } }, schema)).toEqual({ $or: [{ title: { $exists: false } }, { title: { $in: [null, ''] } }] });
  });
});

describe('parseWhere and parseOrder', () => {
  it('parses JSON from the query string', () => {
    expect(parseWhere('{"open":true}', schema)).toEqual({ 'fields.open': true });
    expect(() => parseWhere('{nope', schema)).toThrow(QueryError);
    expect(() => parseWhere('[1]', schema)).toThrow(QueryError);
  });

  it('orders by published date by default, and only by single values', () => {
    expect(parseOrder(undefined, schema)).toEqual({ publishedAt: -1, _id: 1 });
    expect(parseOrder('budget,-title', schema)).toEqual({ 'fields.budget': 1, title: -1, _id: 1 });
    expect(() => parseOrder('tags', schema)).toThrow(/holds a list/);
  });
});

describe('localized delivery queries', () => {
  const localizedSchema: FieldDef[] = [
    { uid: 'title', displayName: 'Title', type: 'text', required: true, localized: true },
    { uid: 'summary', displayName: 'Summary', type: 'multiline', localized: true },
    { uid: 'price', displayName: 'Price', type: 'number' },
  ];

  it('builds fallback-aware $or filters for localized fields in a non-default locale', () => {
    expect(buildFilter({ summary: { $contains: 'tasse' } }, localizedSchema, { locale: 'fr-fr', defaultLocale: 'en-us' })).toEqual({
      $or: [
        { $and: [{ 'translations.fr-fr.summary': { $exists: true, $nin: [null, ''] } }, { 'translations.fr-fr.summary': { $regex: 'tasse', $options: 'i' } }] },
        { $and: [{ $or: [{ 'translations.fr-fr.summary': { $exists: false } }, { 'translations.fr-fr.summary': { $in: [null, ''] } }] }, { 'fields.summary': { $regex: 'tasse', $options: 'i' } }] },
      ],
    });
    // Non-localized fields stay on fields.<uid>
    expect(buildFilter({ price: { $gte: 10 } }, localizedSchema, { locale: 'fr-fr', defaultLocale: 'en-us' })).toEqual({
      'fields.price': { $gte: 10 },
    });
    // Default locale stays on fields.<uid> / title
    expect(buildFilter({ title: 'Mug' }, localizedSchema, { locale: 'en-us', defaultLocale: 'en-us' })).toEqual({
      title: 'Mug',
    });
  });

  it('orders by the localized field path when sorting a localized field in a non-default locale', () => {
    expect(parseOrder('title', localizedSchema, { locale: 'fr-fr', defaultLocale: 'en-us' })).toEqual({
      'translations.fr-fr.title': 1,
      'fields.title': 1,
      _id: 1,
    });
    expect(parseOrder('-price', localizedSchema, { locale: 'fr-fr', defaultLocale: 'en-us' })).toEqual({
      'fields.price': -1,
      _id: 1,
    });
  });
});
