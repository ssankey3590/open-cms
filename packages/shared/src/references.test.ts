import { describe, expect, it } from 'vitest';
import { resolveDocument } from './document';
import { buildEntryValidator, collectReferences, entryErrors } from './entries';
import { validateSchema, type FieldDef } from './fields';
import { diffSchemas } from './schemaDiff';
import { DEFAULT_PAGE, DEFAULT_THEME, validateTemplate } from './templates';

const author: FieldDef = { uid: 'author', displayName: 'Author', type: 'reference', refTo: ['person'] };
const related: FieldDef = { uid: 'related', displayName: 'Related', type: 'reference', refTo: ['article', 'page'], multiple: true };
const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  author,
  related,
  { uid: 'sections', displayName: 'Sections', type: 'group', multiple: true, fields: [{ uid: 'owner', displayName: 'Owner', type: 'reference', refTo: ['person'] }] },
];
const A = 'a'.repeat(24);
const B = 'b'.repeat(24);

describe('reference fields', () => {
  it('must link to content types that exist, each once', () => {
    expect(validateSchema(schema, { contentTypes: ['person', 'article', 'page'] }).issues).toEqual([]);
    expect(validateSchema([{ ...author, refTo: ['nope', 'nope'] }], { contentTypes: ['person'] }).issues).toEqual([
      { path: [0, 'refTo', 0], message: 'There\'s no content type "nope"' },
      { path: [0, 'refTo', 1], message: '"nope" is listed twice' },
    ]);
    expect(validateSchema([{ ...author, refTo: [] }]).issues[0]!.message).toBe('Choose at least one content type to link to');
  });

  it('hold entry ids', () => {
    const v = buildEntryValidator(schema);
    const errors = (values: object) => { const r = v.safeParse(values); return r.success ? {} : entryErrors(r.error); };
    expect(errors({ title: 'x', author: A, related: [A, B], sections: [{ owner: B }] })).toEqual({});
    expect(errors({ title: 'x', author: 'robert"); drop', related: ['x'] })).toEqual({ author: 'Choose an entry', 'related.0': 'Choose an entry' });
    expect(errors({ title: 'x', author: '' })).toEqual({});   // optional
  });

  it('are collected with their paths, including inside groups', () => {
    expect(collectReferences(schema, { author: A, related: [B, 'junk'], sections: [{ owner: A }] })).toEqual([
      { path: 'author', id: A, refTo: ['person'] },
      { path: 'related.0', id: B, refTo: ['article', 'page'] },
      { path: 'sections.0.owner', id: A, refTo: ['person'] },
    ]);
  });

  it('warn when a content type can no longer be linked to', () => {
    expect(diffSchemas([related], [{ ...related, refTo: ['article'] }])).toEqual([
      { path: 'Related', message: 'No longer links to page', breaking: true },
    ]);
  });

  it('print the linked entry\'s title in documents', () => {
    const ir = resolveDocument({
      layout: [{ type: 'text', text: 'By {{author}}' }, { type: 'list', path: 'related' }],
      theme: DEFAULT_THEME, page: DEFAULT_PAGE,
    }, schema, { author: A, related: [A, B] }, 'pdf', '', { [A]: 'Ada Lovelace', [B]: 'On engines' });
    expect(ir.nodes).toEqual([
      { kind: 'paragraph', style: 'body', text: 'By Ada Lovelace' },
      { kind: 'list', ordered: false, items: ['Ada Lovelace', 'On engines'] },
    ]);
  });

  it('can\'t be followed into from a template', () => {
    const r = validateTemplate({ layout: [{ type: 'text', text: '{{author.name}}' }], theme: DEFAULT_THEME, page: DEFAULT_PAGE }, schema);
    expect(r.warnings[0]!.message).toMatch(/"author" is a reference/);
  });
});
