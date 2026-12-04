import { describe, expect, it } from 'vitest';
import type { FieldDef } from './fields';
import { formSteps, normalizeFormLayout, validateFormLayout } from './formLayout';

const text = (uid: string): FieldDef => ({ uid, displayName: uid, type: 'text' });
const schema = [text('a'), text('b'), text('c')];

describe('normalizeFormLayout', () => {
  it('leaves an empty layout empty (a single-page form)', () => {
    expect(normalizeFormLayout({ steps: [] }, schema)).toEqual({ steps: [] });
  });

  it('drops unknown and repeated fields and puts unplaced ones in the last step', () => {
    const layout = { steps: [{ title: 'One', fields: ['c', 'gone', 'c'] }, { title: 'Two', fields: [] }] };
    expect(normalizeFormLayout(layout, schema)).toEqual({
      steps: [{ title: 'One', fields: ['c'] }, { title: 'Two', fields: ['a', 'b'] }],
    });
  });
});

describe('validateFormLayout', () => {
  it('accepts a layout and returns it normalized', () => {
    const r = validateFormLayout({ steps: [{ title: 'One', fields: ['a'] }, { title: 'Two', fields: ['b'] }] }, schema);
    expect(r.issues).toEqual([]);
    expect(r.layout?.steps[1]?.fields).toEqual(['b', 'c']);
  });

  it('reports steps without a title or fields', () => {
    const r = validateFormLayout({ steps: [{ title: ' ', fields: ['a', 'b', 'c'] }, { title: 'Empty', fields: [] }] }, schema);
    expect(r.layout).toBeNull();
    expect(r.issues).toEqual([
      { step: 0, message: 'Step 1 needs a title' },
      { step: 1, message: 'Step 2 has no fields' },
    ]);
  });

  it('rejects a malformed layout', () => {
    expect(validateFormLayout({ steps: [{ title: 'x', fields: ['$bad'] }] }, schema).layout).toBeNull();
    expect(validateFormLayout({ steps: [], extra: 1 }, schema).layout).toBeNull();
  });
});

describe('formSteps', () => {
  it('is one step with every field when there is no layout', () => {
    expect(formSteps(schema, undefined)).toEqual([{ title: 'Fields', fields: schema }]);
  });

  it('keeps schema order within a step', () => {
    const steps = formSteps(schema, { steps: [{ title: 'Only', fields: ['c', 'a', 'b'] }] });
    expect(steps[0]!.fields.map(f => f.uid)).toEqual(['a', 'b', 'c']);
  });
});
