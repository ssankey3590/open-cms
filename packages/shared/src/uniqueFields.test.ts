import { describe, expect, it } from 'vitest';
import { validateSchema, type FieldDef } from './fields';
import { uniqueFields, uniqueKey, uniqueKeys, uniqueSignature } from './uniqueFields';

const code: FieldDef = { uid: 'code', displayName: 'Code', type: 'text', unique: true };
const number: FieldDef = { uid: 'number', displayName: 'Number', type: 'number', unique: true };

describe('uniqueKey', () => {
  it('compares text without case, surrounding spaces or Unicode form', () => {
    expect(uniqueKey(code, '  ABC-1 ')).toBe('code:abc-1');
    expect(uniqueKey(code, 'abc-1')).toBe('code:abc-1');
    // "é" as one code point and as e + combining accent
    expect(uniqueKey(code, 'Caf\u00e9')).toBe(uniqueKey(code, 'Cafe\u0301'));
  });

  it('writes numbers in one form', () => {
    expect(uniqueKey(number, 7)).toBe('number:7');
    expect(uniqueKey(number, 7.0)).toBe('number:7');
    expect(uniqueKey(number, -0)).toBe('number:0');
    expect(uniqueKey(number, 0.5)).toBe('number:0.5');
  });

  it('reserves nothing for an empty value', () => {
    expect(uniqueKey(code, '')).toBeNull();
    expect(uniqueKey(code, '   ')).toBeNull();
    expect(uniqueKey(code, undefined)).toBeNull();
    expect(uniqueKey(number, null)).toBeNull();
  });

  it('ignores values of the wrong type and fields that aren’t unique', () => {
    expect(uniqueKey(code, 12)).toBeNull();
    expect(uniqueKey(number, '12')).toBeNull();
    expect(uniqueKey({ ...code, unique: undefined }, 'abc')).toBeNull();
  });
});

describe('uniqueKeys', () => {
  const schema: FieldDef[] = [
    { uid: 'title', displayName: 'Title', type: 'text', required: true },
    code,
    number,
  ];

  it('lists a key per filled-in unique field', () => {
    expect(uniqueKeys(schema, { title: 'A', code: 'X', number: 3 })).toEqual(['code:x', 'number:3']);
    expect(uniqueKeys(schema, { title: 'A', code: '' })).toEqual([]);
  });

  it('names the unique fields and changes signature when they change', () => {
    expect(uniqueFields(schema).map(f => f.uid)).toEqual(['code', 'number']);
    expect(uniqueSignature(schema)).toBe(uniqueSignature(JSON.parse(JSON.stringify(schema)) as FieldDef[]));
    expect(uniqueSignature(schema)).not.toBe(uniqueSignature([schema[0]!, code]));
    expect(uniqueSignature(schema)).not.toBe(uniqueSignature([schema[0]!, { ...code, uid: 'sku' }, number]));
  });
});

describe('validateSchema and unique fields', () => {
  const title: FieldDef = { uid: 'title', displayName: 'Title', type: 'text', required: true };
  const issues = (schema: unknown, opts = {}) => validateSchema(schema, opts).issues;

  it('allows unique single-line text and numbers at the top level', () => {
    expect(issues([{ ...title, unique: true }, number])).toEqual([]);
  });

  it('allows it only on text and number fields', () => {
    expect(issues([title, { uid: 'when', displayName: 'When', type: 'date', unique: true }])).not.toEqual([]);
  });

  it('refuses lists, translatable and Markdown text', () => {
    expect(issues([title, { ...code, multiple: true }])).toEqual([{ path: [1, 'unique'], message: 'A unique field holds one value' }]);
    expect(issues([title, { ...code, localized: true }])).toEqual([{ path: [1, 'unique'], message: 'A unique field can’t be translatable' }]);
    expect(issues([title, { ...code, options: { markdown: true } }])).toEqual([{ path: [1, 'unique'], message: 'Markdown text can’t be unique' }]);
  });

  it('refuses it below the top level and in global fields and sections', () => {
    const nested = 'Only top-level fields of a content type can be unique';
    expect(issues([title, { uid: 'g', displayName: 'G', type: 'group', fields: [code] }])).toEqual([{ path: [1, 'fields', 0, 'unique'], message: nested }]);
    expect(issues([title, { uid: 'b', displayName: 'B', type: 'blocks', blocks: [{ uid: 'x', displayName: 'X', type: 'group', fields: [code] }] }]))
      .toEqual([{ path: [1, 'blocks', 0, 'fields', 0, 'unique'], message: nested }]);
    expect(issues([code], { isGlobalField: true })).toEqual([{ path: [0, 'unique'], message: nested }]);
    expect(issues([code], { isSection: true })).toEqual([{ path: [0, 'unique'], message: nested }]);
  });
});
