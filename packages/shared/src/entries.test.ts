import { describe, expect, it } from 'vitest';
import { buildEntryValidator, entryErrors, initialItem, initialValues } from './entries';
import type { FieldDef, GlobalFieldMap } from './fields';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true, options: { maxLength: 20 } },
  { uid: 'summary', displayName: 'Summary', type: 'multiline' },
  { uid: 'budget', displayName: 'Budget', type: 'number', options: { min: 0, integer: true } },
  { uid: 'approved', displayName: 'Approved', type: 'boolean' },
  { uid: 'due', displayName: 'Due', type: 'date', options: { min: '2026-01-01' } },
  { uid: 'phase', displayName: 'Phase', type: 'select', options: { choices: [{ value: 'plan', label: 'Plan' }, { value: 'build', label: 'Build' }] } },
  { uid: 'tags', displayName: 'Tags', type: 'select', multiple: true, options: { choices: [{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }] } },
  { uid: 'risks', displayName: 'Risks', type: 'text', multiple: true, required: true },
  { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [
    { uid: 'name', displayName: 'Name', type: 'text', required: true },
    { uid: 'email', displayName: 'Email', type: 'text', options: { format: 'email' } },
  ] },
  { uid: 'home', displayName: 'Home', type: 'global_field', globalFieldUid: 'address' },
];
const globals: GlobalFieldMap = {
  address: { title: 'Address', schema: [{ uid: 'street', displayName: 'Street', type: 'text', required: true }] },
};

const validator = buildEntryValidator(schema, globals);
const errorsFor = (values: object) => {
  const r = validator.safeParse(values);
  return r.success ? {} : entryErrors(r.error);
};

describe('initialValues', () => {
  it('builds an empty form, resolving global fields', () => {
    expect(initialValues(schema, globals)).toEqual({
      title: '', summary: '', budget: null, approved: false, due: '', phase: '', tags: [],
      risks: [], contacts: [], home: { street: '' },
    });
  });

  it('builds a new list item', () => {
    expect(initialItem(schema[8]!, globals)).toEqual({ name: '', email: '' });
  });
});

describe('buildEntryValidator', () => {
  const valid = {
    title: 'Website', summary: '', budget: 1000, approved: true, due: '2026-03-01', phase: 'plan', tags: ['x'],
    risks: ['Scope creep'], contacts: [{ name: 'Ada', email: 'ada@example.com' }], home: { street: '1 Main St' },
  };

  it('accepts valid values', () => {
    expect(errorsFor(valid)).toEqual({});
  });

  it('accepts empty optional fields as an untouched form leaves them', () => {
    const values = { ...initialValues(schema, globals), title: 'Website', risks: ['r'], home: { street: 's' } };
    expect(errorsFor(values)).toEqual({});
  });

  it('reports required fields, including inside groups and global fields', () => {
    expect(errorsFor(initialValues(schema, globals))).toEqual({
      title: 'Required',
      risks: 'Required',
      'home.street': 'Required',
    });
    expect(errorsFor({ ...valid, title: '   ' })).toEqual({ title: 'Required' });
  });

  it('enforces constraints with readable messages and nested paths', () => {
    expect(errorsFor({
      ...valid,
      title: 'x'.repeat(21),
      budget: 1.5,
      due: '2025-12-31',
      phase: 'ship',
      tags: ['x', 'x'],
      risks: [''],
      contacts: [{ name: 'Ada', email: 'not-an-email' }],
    })).toEqual({
      title: 'At most 20 characters',
      budget: 'Enter a whole number',
      due: 'On or after 2026-01-01',
      phase: 'Choose one of the options',
      tags: 'Each choice can be selected once',
      'risks.0': 'Required',
      'contacts.0.email': 'Enter a valid email address',
    });
  });

  it('rejects values of the wrong type', () => {
    expect(errorsFor({ ...valid, budget: '12' })).toEqual({ budget: 'Enter a number' });
    expect(errorsFor({ ...valid, approved: 'yes' })).toHaveProperty('approved');
  });

  it('treats a missing key like an empty value (e.g. a field added after the entry was saved)', () => {
    const rest: Record<string, unknown> = { ...valid };
    delete rest.summary;
    delete rest.risks;
    expect(errorsFor(rest)).toEqual({ risks: 'Required' });
    expect(validator.parse({ ...rest, risks: ['r'] })).not.toHaveProperty('summary');
  });

  it('drops keys that are not in the schema', () => {
    const r = validator.parse({ ...valid, removed_field: 'old value' });
    expect(r).not.toHaveProperty('removed_field');
  });

  it('checks URL and slug formats', () => {
    const v = buildEntryValidator([
      { uid: 'site', displayName: 'Site', type: 'text', options: { format: 'url' } },
      { uid: 'slug', displayName: 'Slug', type: 'text', options: { format: 'slug' } },
    ]);
    expect(v.safeParse({ site: 'https://opencms.dev/a?b=1', slug: 'hello-world' }).success).toBe(true);
    expect(v.safeParse({ site: 'javascript:alert(1)' }).success).toBe(false);
    expect(v.safeParse({ slug: 'Hello World' }).success).toBe(false);
  });

  it('checks a regex pattern against the whole value, with its own message', () => {
    const v = buildEntryValidator([
      { uid: 'code', displayName: 'Code', type: 'text', options: { format: 'regex', pattern: '[A-Z]{3}-\\d{4}', patternMessage: 'Use the form ABC-1234' } },
      { uid: 'plain', displayName: 'Plain', type: 'text', options: { format: 'regex', pattern: '(?i)yes|no' } },
    ]);
    const errors = (values: object) => {
      const r = v.safeParse(values);
      return r.success ? {} : entryErrors(r.error);
    };
    expect(errors({ code: 'ABC-1234', plain: 'YES' })).toEqual({});
    expect(errors({ code: 'xABC-1234' })).toEqual({ code: 'Use the form ABC-1234' });
    expect(errors({ code: 'ABC-12345' })).toEqual({ code: 'Use the form ABC-1234' });
    expect(errors({ plain: 'maybe' })).toEqual({ plain: "Doesn't match the required pattern" });
  });

  it('checks a catastrophic-backtracking pattern in linear time', () => {
    const v = buildEntryValidator([{ uid: 'a', displayName: 'A', type: 'text', options: { format: 'regex', pattern: '(a+)+b', maxLength: 1000 } }]);
    const start = Date.now();
    expect(v.safeParse({ a: 'a'.repeat(999) + '!' }).success).toBe(false);
    expect(Date.now() - start).toBeLessThan(1000);   // RegExp would take longer than the universe
  });
});
describe('buildEntryValidator (partial, for drafts)', () => {
  const draft = buildEntryValidator(schema, globals, { partial: true });
  const draftErrors = (values: object) => {
    const r = draft.safeParse(values);
    return r.success ? {} : entryErrors(r.error);
  };

  it('accepts an untouched form, required fields and all', () => {
    expect(draftErrors(initialValues(schema, globals))).toEqual({});
    expect(draftErrors({})).toEqual({});
  });

  it('accepts list items that have not been filled in yet', () => {
    expect(draftErrors({ risks: [''], contacts: [{ name: '', email: '' }] })).toEqual({});
  });

  it('still enforces types and limits on what is filled in', () => {
    expect(draftErrors({ title: 'x'.repeat(21), budget: 'lots', contacts: [{ name: '', email: 'nope' }] })).toEqual({
      title: 'At most 20 characters',
      budget: 'Enter a number',
      'contacts.0.email': 'Enter a valid email address',
    });
  });
});

describe('Auto ID, Parent ID and Child IDs values', () => {
  const tasks: FieldDef[] = [{
    uid: 'tasks', displayName: 'Tasks', type: 'group', multiple: true, fields: [
      { uid: 'id', displayName: 'ID', type: 'auto_id', options: { prefix: 'CAD-', digits: 3 } },
      { uid: 'parent', displayName: 'Parent', type: 'parent_id' },
      { uid: 'children', displayName: 'Children', type: 'child_ids' },
      { uid: 'name', displayName: 'Name', type: 'text' },
    ],
  } as unknown as FieldDef];
  const errors = (values: object, partial = false) => {
    const r = buildEntryValidator(tasks, {}, { partial }).safeParse(values);
    return r.success ? {} : entryErrors(r.error);
  };

  it('starts a new item with no ID, no parent and no children yet', () => {
    expect(initialItem(tasks[0]!)).toEqual({ id: null, parent: null, children: [], name: '' });
  });

  it('accepts IDs with the prefix and digits, a parent ID or none, and a list of child IDs', () => {
    const items = [
      { id: 'CAD-001', parent: null, children: ['CAD-002'], name: 'Dig' },
      { id: 'CAD-002', parent: 'CAD-001', children: [], name: 'Pour' },
      { id: null, parent: null, children: [], name: 'Not numbered yet' },
    ];
    expect(errors({ tasks: items })).toEqual({});
    expect(errors({ tasks: items }, true)).toEqual({});
    expect(buildEntryValidator(tasks).parse({ tasks: items })).toEqual({ tasks: items });
  });

  it('refuses an ID with another prefix or without the digits: entries can’t change the prefix', () => {
    expect(errors({ tasks: [
      { id: 'CAD-1', parent: null, children: [], name: 'a' },
      { id: 'X-002', parent: null, children: [], name: 'b' },
    ] }, true)).toEqual({ 'tasks.0.id': 'Should look like CAD-001', 'tasks.1.id': 'Should look like CAD-001' });
  });

  it('refuses values of the wrong type', () => {
    const found = errors({ tasks: [{ id: 7, parent: ['CAD-001'], children: 'CAD-002', name: 'a' }] }, true);
    expect(Object.keys(found).sort()).toEqual(['tasks.0.children', 'tasks.0.id', 'tasks.0.parent']);
  });
});
