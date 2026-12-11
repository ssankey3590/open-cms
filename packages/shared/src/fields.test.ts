import { describe, expect, it } from 'vitest';
import {
  FIELD_TYPE_INFO,
  blockTitleProblem,
  referencedGlobalFields,
  resolveSchema,
  toUid,
  validateSchema,
  validateTitleField,
  type FieldDef,
  type GlobalFieldMap,
} from './fields';

const title: FieldDef = { uid: 'title', displayName: 'Title', type: 'text', required: true };
const address: GlobalFieldMap = {
  address: { title: 'Address', schema: [{ uid: 'street', displayName: 'Street', type: 'text' }] },
};

function issuesOf(schema: unknown, opts = {}) {
  return validateSchema(schema, opts).issues;
}

describe('validateSchema: structure', () => {
  it('accepts a valid schema and returns it', () => {
    const schema: FieldDef[] = [
      title,
      { uid: 'budget', displayName: 'Budget', type: 'number', options: { min: 0, integer: true } },
      { uid: 'phase', displayName: 'Phase', type: 'select', options: { choices: [{ value: 'a', label: 'A' }] } },
      { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [
        { uid: 'email', displayName: 'Email', type: 'text', options: { format: 'email' } },
      ] },
    ];
    expect(validateSchema(schema)).toEqual({ schema, issues: [] });
  });

  it('requires at least one field', () => {
    expect(issuesOf([])).toEqual([expect.objectContaining({ message: 'Add at least one field' })]);
  });

  it('rejects bad uids, unknown types and unknown properties, with paths', () => {
    expect(issuesOf([{ uid: 'Bad Uid', displayName: 'X', type: 'text' }])[0]!.path).toEqual([0, 'uid']);
    expect(issuesOf([{ uid: 'a', displayName: 'X', type: 'video' }])).toHaveLength(1);
    expect(issuesOf([{ uid: 'a', displayName: 'X', type: 'text', pattern: '(a+)+$' }])).toHaveLength(1);
  });

  it('rejects uids that could act as Mongo operators or paths', () => {
    for (const uid of ['$where', 'a.b', '_id', '__proto__']) {
      expect(issuesOf([{ uid, displayName: 'X', type: 'text' }]).length).toBeGreaterThan(0);
    }
  });
});

describe('validateSchema: rules', () => {
  it('rejects duplicate uids within a level but allows them in different groups', () => {
    expect(issuesOf([title, { ...title, displayName: 'Again' }])[0]).toMatchObject({ path: [1, 'uid'] });
    expect(issuesOf([
      title,
      { uid: 'g', displayName: 'G', type: 'group', fields: [{ uid: 'title', displayName: 'T', type: 'text' }] },
    ])).toEqual([]);
  });

  it('rejects reserved uids', () => {
    expect(issuesOf([{ uid: 'created_at', displayName: 'X', type: 'text' }])[0]!.message).toMatch(/reserved/);
  });

  it('rejects inverted ranges and duplicate choices', () => {
    expect(issuesOf([{ uid: 'n', displayName: 'N', type: 'number', options: { min: 5, max: 1 } }])).toHaveLength(1);
    expect(issuesOf([{ uid: 'd', displayName: 'D', type: 'date', options: { min: '2026-02-01', max: '2026-01-01' } }])).toHaveLength(1);
    expect(issuesOf([{ uid: 's', displayName: 'S', type: 'select', options: { choices: [
      { value: 'a', label: 'A' }, { value: 'a', label: 'Also A' },
    ] } }])[0]!.path).toEqual([0, 'options', 'choices', 1, 'value']);
  });

  it('checks regex patterns: needed with the Regex format, RE2 syntax, refused without it', () => {
    const text = (options: object) => issuesOf([{ uid: 't', displayName: 'T', type: 'text', options }]);
    expect(text({ format: 'regex', pattern: '^[a-z]+$', patternMessage: 'Lowercase only' })).toEqual([]);
    expect(text({ format: 'regex' })).toEqual([{ path: [0, 'options', 'pattern'], message: 'Enter a pattern' }]);
    expect(text({ format: 'regex', pattern: '(abc' })[0]!.message).toMatch(/^Not a valid pattern: missing closing \)/);
    expect(text({ format: 'regex', pattern: '(a)\\1' })[0]!.message).toMatch(/Backreferences/);
    expect(text({ format: 'regex', pattern: '(?=a)a' })[0]!.message).toMatch(/Lookahead/);
    expect(text({ format: 'regex', pattern: '((a{100}){100}){100}' })[0]!.message).toMatch(/invalid repeat count/);
    expect(text({ format: 'regex', pattern: 'a'.repeat(501) })[0]!.path).toEqual([0, 'options', 'pattern']);
    expect(text({ format: 'slug', pattern: 'a' })).toEqual([{ path: [0, 'options', 'pattern'], message: 'A pattern needs the Regex format' }]);
    expect(text({ patternMessage: 'x' })[0]!.path).toEqual([0, 'options', 'patternMessage']);
  });

  it('rejects required/multiple combinations that mean nothing', () => {
    expect(issuesOf([{ uid: 'b', displayName: 'B', type: 'boolean', required: true }])).toHaveLength(1);
    expect(issuesOf([{ uid: 'b', displayName: 'B', type: 'boolean', multiple: true }])).toHaveLength(1);
    expect(issuesOf([{ uid: 'g', displayName: 'G', type: 'group', required: true, fields: [title] }])).toHaveLength(1);
    expect(issuesOf([{ uid: 'g', displayName: 'G', type: 'group', required: true, multiple: true, fields: [title] }])).toEqual([]);
  });

  it('limits group nesting depth', () => {
    let field: FieldDef = title;
    for (let i = 0; i < 5; i++) field = { uid: `g${i}`, displayName: 'G', type: 'group', fields: [field] };
    expect(issuesOf([field]).some(i => /nested/.test(i.message))).toBe(true);
  });

  it('checks global field references, and forbids them inside global fields', () => {
    const ref: FieldDef = { uid: 'addr', displayName: 'Address', type: 'global_field', globalFieldUid: 'address' };
    expect(issuesOf([ref], { globalFields: address })).toEqual([]);
    expect(issuesOf([ref], { globalFields: {} })[0]!.message).toMatch(/does not exist/);
    expect(issuesOf([ref], { globalFields: address, isGlobalField: true })[0]!.message).toMatch(/cannot contain/);
  });
});

describe('validateTitleField', () => {
  it('requires a required, single-value, top-level text field', () => {
    expect(validateTitleField([title], 'title')).toEqual([]);
    expect(validateTitleField([title], 'missing')).toHaveLength(1);
    expect(validateTitleField([{ ...title, required: false }], 'title')).toHaveLength(1);
    expect(validateTitleField([{ ...title, multiple: true }], 'title')).toHaveLength(1);
  });
  it('is plain text: titles show in lists and on tabs, so they can\'t be Markdown', () => {
    expect(validateTitleField([{ ...title, options: { markdown: true } }], 'title')).toEqual([{ path: [0, 'options', 'markdown'], message: 'The title field can’t be Markdown' }]);
    expect(blockTitleProblem([{ ...title, options: { markdown: true } }], 'title')).toBe('The title field can’t be Markdown');
  });
});

describe('validateSchema: Markdown text', () => {
  it('lets single-line and multi-line text hold Markdown', () => {
    expect(issuesOf([
      { uid: 'summary', displayName: 'Summary', type: 'multiline', options: { markdown: true, maxLength: 500 } },
      { uid: 'tagline', displayName: 'Tagline', type: 'text', options: { markdown: true, maxLength: 80 } },
    ])).toEqual([]);
    expect(issuesOf([{ uid: 'body', displayName: 'Body', type: 'rich_text', options: { markdown: true } }])).not.toEqual([]);
  });

  it('can\'t be combined with a format, or hold several values', () => {
    expect(issuesOf([{ uid: 'site', displayName: 'Site', type: 'text', options: { markdown: true, format: 'url' } }]))
      .toEqual([{ path: [0, 'options', 'markdown'], message: 'Markdown text can’t also have a format' }]);
    expect(issuesOf([{ uid: 'notes', displayName: 'Notes', type: 'multiline', multiple: true, options: { markdown: true } }]))
      .toEqual([{ path: [0, 'multiple'], message: 'Markdown text holds one value; put it in a group with multiple items for several' }]);
  });
});

describe('resolveSchema and helpers', () => {
  it('replaces global field references with groups', () => {
    const resolved = resolveSchema([{ uid: 'addr', displayName: 'Address', type: 'global_field', globalFieldUid: 'address', multiple: true }], address);
    expect(resolved).toEqual([{
      uid: 'addr', displayName: 'Address', multiple: true, type: 'group',
      fields: [{ uid: 'street', displayName: 'Street', type: 'text' }],
    }]);
  });

  it('lists referenced global fields, including inside groups', () => {
    expect(referencedGlobalFields([
      { uid: 'a', displayName: 'A', type: 'global_field', globalFieldUid: 'address' },
      { uid: 'g', displayName: 'G', type: 'group', fields: [{ uid: 'b', displayName: 'B', type: 'global_field', globalFieldUid: 'phone' }] },
    ]).sort()).toEqual(['address', 'phone']);
  });

  it('derives uids from names', () => {
    expect(toUid('Project Title')).toBe('project_title');
    expect(toUid('  2nd Phase! ')).toBe('f_2nd_phase');
    expect(toUid('!!!')).toBe('field');
  });
});

describe('validateSchema: Auto ID, Parent ID and Child IDs', () => {
  const autoId = (options: object = { prefix: 'CAD-' }, extra: object = {}) => ({ uid: 'id', displayName: 'ID', type: 'auto_id', options, ...extra });
  const parent = (extra: object = {}) => ({ uid: 'parent', displayName: 'Parent', type: 'parent_id', ...extra });
  const children = (extra: object = {}) => ({ uid: 'children', displayName: 'Children', type: 'child_ids', ...extra });
  const name = { uid: 'name', displayName: 'Name', type: 'text' };
  const tasks = (fields: object[], extra: object = {}) => ({ uid: 'tasks', displayName: 'Tasks', type: 'group', multiple: true, fields, ...extra });
  const info = FIELD_TYPE_INFO as Record<string, { label: string } | undefined>;

  it('names the three field types', () => {
    expect(info.auto_id?.label).toBe('Auto ID');
    expect(info.parent_id?.label).toBe('Parent ID');
    expect(info.child_ids?.label).toBe('Child IDs');
  });

  it('accepts a list of groups with one of each and the Auto ID’s settings', () => {
    expect(issuesOf([title, tasks([autoId(), parent(), children(), name])])).toEqual([]);
    expect(issuesOf([title, tasks([autoId({ prefix: 'CAD-', digits: 3, start: 0, recount: 'on_remove' }), name])])).toEqual([]);
    expect(issuesOf([title, tasks([autoId({ prefix: 'T-', recount: 'manual' }), name])])).toEqual([]);
    expect(issuesOf([title, tasks([autoId({}), name])])).toEqual([]);
  });

  it('puts an Auto ID directly in a list of groups, one per list', () => {
    const where = 'An Auto ID goes directly in a list of groups';
    expect(issuesOf([title, autoId()])).toEqual([{ path: [1, 'type'], message: where }]);
    expect(issuesOf([title, { uid: 'g', displayName: 'G', type: 'group', fields: [autoId()] }])).toEqual([{ path: [1, 'fields', 0, 'type'], message: where }]);
    expect(issuesOf([title, tasks([autoId(), { ...autoId(), uid: 'id2' }])])).toEqual([{ path: [1, 'fields', 1, 'type'], message: 'A list can have one Auto ID' }]);
  });

  it('keeps the list out of other lists, modular blocks, global fields, sections and reusable blocks', () => {
    const nested = 'A list with Auto IDs can’t be inside another list, modular blocks, a global field, a section or a reusable block';
    expect(issuesOf([title, { uid: 'outer', displayName: 'Outer', type: 'group', multiple: true, fields: [tasks([autoId()])] }]))
      .toEqual([{ path: [1, 'fields', 0, 'fields', 0, 'type'], message: nested }]);
    expect(issuesOf([title, { uid: 'b', displayName: 'B', type: 'blocks', blocks: [{ uid: 'x', displayName: 'X', type: 'group', fields: [tasks([autoId()])] }] }]))
      .toEqual([{ path: [1, 'blocks', 0, 'fields', 0, 'fields', 0, 'type'], message: nested }]);
    expect(issuesOf([tasks([autoId()])], { isGlobalField: true })).toEqual([{ path: [0, 'fields', 0, 'type'], message: nested }]);
    expect(issuesOf([tasks([autoId()])], { isSection: true })).toEqual([{ path: [0, 'fields', 0, 'type'], message: nested }]);
    expect(issuesOf([tasks([autoId()])], { isBlock: true })).toEqual([{ path: [0, 'fields', 0, 'type'], message: nested }]);
  });

  it('doesn’t let a list with Auto IDs be translatable', () => {
    expect(issuesOf([title, tasks([autoId(), name], { localized: true })])).toEqual([{ path: [1, 'localized'], message: 'A list with Auto IDs can’t be translatable' }]);
  });

  it('needs an Auto ID in the list for a Parent ID or Child IDs, one of each', () => {
    const first = 'Add an Auto ID to this list first';
    expect(issuesOf([title, tasks([parent(), children(), name])])).toEqual([
      { path: [1, 'fields', 0, 'type'], message: first },
      { path: [1, 'fields', 1, 'type'], message: first },
    ]);
    expect(issuesOf([title, tasks([autoId(), parent(), parent({ uid: 'parent2' }), children(), children({ uid: 'children2' })])])).toEqual([
      { path: [1, 'fields', 2, 'type'], message: 'A list can have one Parent ID' },
      { path: [1, 'fields', 4, 'type'], message: 'A list can have one Child IDs field' },
    ]);
  });

  it('doesn’t let them be multiple, required, unique or translatable', () => {
    const cases = [
      { label: 'Auto ID', index: 0, list: (flag: object) => tasks([autoId(undefined, flag), name]) },
      { label: 'Parent ID', index: 1, list: (flag: object) => tasks([autoId(), parent(flag), name]) },
      { label: 'Child IDs', index: 1, list: (flag: object) => tasks([autoId(), children(flag), name]) },
    ];
    for (const { label, index, list } of cases) {
      const at = (flag: string) => issuesOf([title, list({ [flag]: true })]);
      expect(at('multiple')).toContainEqual({ path: [1, 'fields', index, 'multiple'], message: `${label} fields hold one value` });
      expect(at('required')).toContainEqual({ path: [1, 'fields', index, 'required'], message: `${label} fields can’t be required` });
      expect(at('unique')).toContainEqual({ path: [1, 'fields', index, 'unique'], message: `${label} fields can’t be unique` });
      expect(at('localized')).toContainEqual({ path: [1, 'fields', index, 'localized'], message: `${label} fields can’t be translatable` });
    }
  });

  it('checks the prefix, digits, start number and recount setting', () => {
    const at = [1, 'fields', 0, 'options'];
    const prefix = (p: string) => issuesOf([title, tasks([autoId({ prefix: p })])]);
    expect(prefix('CAD#')).toEqual([{ path: [...at, 'prefix'], message: 'Use only letters, digits, spaces and - _ . / :' }]);
    expect(prefix('C'.repeat(31))).toEqual([{ path: [...at, 'prefix'], message: 'At most 30 characters' }]);
    for (const digits of [0, 11, 2.5]) {
      expect(issuesOf([title, tasks([autoId({ prefix: 'CAD-', digits })])])).toEqual([{ path: [...at, 'digits'], message: 'Enter a whole number from 1 to 10' }]);
    }
    // `format` was the earlier draft's option: unknown now, so refused like any unknown option.
    for (const options of [{ prefix: 'CAD-', start: -1 }, { prefix: 'CAD-', start: 1.5 }, { prefix: 'CAD-', recount: 'sometimes' }, { format: 'CAD-#' }]) {
      const found = issuesOf([title, tasks([autoId(options)])]);
      expect(found.length, JSON.stringify(options)).toBeGreaterThan(0);
      expect(found[0]!.path.slice(0, 4)).toEqual([1, 'fields', 0, 'options']);
    }
  });
});
