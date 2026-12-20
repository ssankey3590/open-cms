import { describe, expect, it } from 'vitest';
import {
  MAX_PROJECTION_FIELDS,
  SYNC_PAGE_LIMIT,
  generateTypes,
  parseFieldProjection,
  projectFields,
  validateFieldProjection,
  type FieldDef,
} from './index';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'summary', displayName: 'Summary', type: 'multiline' },
  { uid: 'price', displayName: 'Price', type: 'number' },
  { uid: 'tags', displayName: 'Tags', type: 'text', multiple: true },
];

describe('deliveryDx helpers', () => {
  it('parses only and except projections and rejects using both', () => {
    expect(parseFieldProjection(undefined, undefined)).toEqual({ projection: null });
    expect(parseFieldProjection('', '')).toEqual({ projection: null });
    expect(parseFieldProjection('title, price, title')).toEqual({
      projection: { mode: 'only', fields: ['title', 'price'] },
    });
    expect(parseFieldProjection(undefined, 'summary, tags')).toEqual({
      projection: { mode: 'except', fields: ['summary', 'tags'] },
    });
    expect(parseFieldProjection('title', 'summary').error).toMatch(/only.*except/i);
  });

  it('rejects malformed field uids and excessive field counts', () => {
    expect(parseFieldProjection('bad-uid').error).toBeTruthy();
    expect(parseFieldProjection('$where').error).toBeTruthy();
    const tooMany = Array.from({ length: MAX_PROJECTION_FIELDS + 1 }, (_, i) => `f_${i}`).join(',');
    expect(parseFieldProjection(tooMany).error).toMatch(/at most/i);
  });

  it('validates projected field uids against the content type schema', () => {
    const ok = parseFieldProjection('title,price').projection;
    expect(validateFieldProjection(ok, schema)).toBeNull();
    const bad = parseFieldProjection('title,unknown_field').projection;
    expect(validateFieldProjection(bad, schema)).toMatch(/unknown_field/);
  });

  it('projects fields using only or except', () => {
    const fields = { title: 'Lamp', summary: 'Warm light', price: 40, tags: ['home'] };
    const only = parseFieldProjection('title,price').projection;
    expect(projectFields(fields, schema, only)).toEqual({ title: 'Lamp', price: 40 });

    const except = parseFieldProjection(undefined, 'summary,tags').projection;
    expect(projectFields(fields, schema, except)).toEqual({ title: 'Lamp', price: 40 });

    expect(projectFields(fields, schema, null)).toEqual(fields);
  });

  it('exports SYNC_PAGE_LIMIT and SyncResponse types in typegen', () => {
    expect(SYNC_PAGE_LIMIT).toBe(100);
    const out = generateTypes({
      project: 'Shop',
      contentTypes: [{ uid: 'product', title: 'Product', schema }],
      globalFields: [],
      locales: ['en-us'],
    });
    expect(out).toContain('export interface SyncEntryItem');
    expect(out).toContain('export interface SyncDeletedEntryItem');
    expect(out).toContain('export type SyncItem');
    expect(out).toContain('export interface SyncResponse');
  });
});
