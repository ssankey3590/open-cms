import { describe, expect, it } from 'vitest';
import type { FieldDef } from './fields';
import { diffSchemas } from './schemaDiff';

const title: FieldDef = { uid: 'title', displayName: 'Title', type: 'text', required: true };
const breaking = (before: FieldDef[], after: FieldDef[]) => diffSchemas(before, after).filter(c => c.breaking);

describe('diffSchemas', () => {
  it('reports nothing for an identical schema', () => {
    expect(diffSchemas([title], [title])).toEqual([]);
  });

  it('treats additions, renames and reordering as safe', () => {
    const before: FieldDef[] = [title, { uid: 'notes', displayName: 'Notes', type: 'multiline' }];
    const after: FieldDef[] = [
      { uid: 'notes', displayName: 'Internal notes', type: 'multiline' },
      title,
      { uid: 'extra', displayName: 'Extra', type: 'text' },
    ];
    expect(breaking(before, after)).toEqual([]);
    expect(diffSchemas(before, after).map(c => c.message)).toEqual(['Renamed from "Notes"', 'Added']);
  });

  it('flags removals, type changes and new requirements', () => {
    const before: FieldDef[] = [title, { uid: 'n', displayName: 'N', type: 'number' }, { uid: 'm', displayName: 'M', type: 'text' }];
    const after: FieldDef[] = [title, { uid: 'n', displayName: 'N', type: 'text' }, { uid: 'm', displayName: 'M', type: 'text', required: true }, { uid: 'r', displayName: 'R', type: 'text', required: true }];
    expect(breaking([...before, { uid: 'gone', displayName: 'Gone', type: 'text' }], after).map(c => c.path))
      .toEqual(['Gone', 'N', 'M', 'R']);
  });

  it('flags tightened constraints but not loosened ones', () => {
    const num = (options: object): FieldDef[] => [{ uid: 'n', displayName: 'N', type: 'number', options }];
    expect(breaking(num({ max: 10 }), num({ max: 5 }))).toHaveLength(1);
    expect(breaking(num({ max: 5 }), num({ max: 10 }))).toHaveLength(0);
    expect(breaking(num({}), num({ integer: true }))).toHaveLength(1);

    const text = (options: object): FieldDef[] => [{ uid: 't', displayName: 'T', type: 'text', options }];
    expect(breaking(text({}), text({ format: 'regex', pattern: '[a-z]+' }))[0]!.message).toBe('Now requires the pattern [a-z]+');
    expect(breaking(text({ format: 'regex', pattern: '[a-z]+' }), text({ format: 'regex', pattern: '[a-c]+' }))).toHaveLength(1);
    expect(breaking(text({ format: 'regex', pattern: 'a' }), text({ format: 'regex', pattern: 'a', patternMessage: 'Just a' }))).toHaveLength(0);

    const sel = (values: string[]): FieldDef[] => [{ uid: 's', displayName: 'S', type: 'select', options: { choices: values.map(value => ({ value, label: value })) } }];
    expect(breaking(sel(['a', 'b']), sel(['a']))[0]!.message).toBe('Choices removed: b');
    expect(breaking(sel(['a']), sel(['a', 'b']))).toHaveLength(0);
  });

  it('compares inside groups with a readable path', () => {
    const group = (fields: FieldDef[]): FieldDef[] => [{ uid: 'contact', displayName: 'Contact', type: 'group', fields }];
    const changes = breaking(group([title, { uid: 'email', displayName: 'Email', type: 'text' }]), group([title]));
    expect(changes).toEqual([expect.objectContaining({ path: 'Contact › Email' })]);
  });
});