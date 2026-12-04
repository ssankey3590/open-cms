import { describe, expect, it } from 'vitest';
import { resolveDocument } from './document';
import { buildEntryValidator, entryErrors } from './entries';
import { libraryField, validateSchema, withLibrarySections, type FieldDef } from './fields';
import { BUILT_IN_SECTIONS, fixedShapeOf, pageTitle, sectionBlock, validateSection } from './sections';
import { validateFormLayout } from './formLayout';
import { defaultTemplate, validateTemplate } from './templates';

const sections = BUILT_IN_SECTIONS.map(sectionBlock);
const pages: FieldDef = { uid: 'pages', displayName: 'Pages', type: 'blocks', library: true, blocks: sections };
const schema: FieldDef[] = [{ uid: 'title', displayName: 'Title', type: 'text', required: true }, { uid: 'client', displayName: 'Client', type: 'text' }, pages];

describe('section definitions', () => {
  it('accepts the built-in sections', () => {
    for (const s of BUILT_IN_SECTIONS) expect(validateSection(s.fields, s.titleField).issues).toEqual([]);
    expect(validateSchema(schema).issues).toEqual([]);
  });

  it('refuses what belongs to one project, blocks and translation flags', () => {
    const issues = validateSection([
      { uid: 'who', displayName: 'Who', type: 'reference', refTo: ['person'] },
      { uid: 'addr', displayName: 'Address', type: 'global_field', globalFieldUid: 'address' },
      { uid: 'inner', displayName: 'Inner', type: 'blocks', blocks: [] },
      { uid: 'text', displayName: 'Text', type: 'text', localized: true },
    ], undefined).issues;
    expect(issues.map(i => [i.path, i.message])).toEqual([
      [[0, 'type'], 'A section is shared by the team’s projects, so it can’t link to one project’s entries'],
      [[1, 'globalFieldUid'], 'A section is shared by the team’s projects, so it can’t use one project’s global fields'],
      [[2, 'type'], 'A section can’t contain a blocks field'],
      [[3, 'localized'], 'Only top-level fields can be translatable; make the group translatable instead'],
    ]);
  });

  it('needs a single-line title field when it names one', () => {
    const fields: FieldDef[] = [{ uid: 'body', displayName: 'Body', type: 'rich_text' }];
    expect(validateSection(fields, 'body').issues).toEqual([{ path: ['titleField'], message: 'The title field must be single line text with one value' }]);
    expect(validateSection(fields, 'heading').issues[0]!.message).toBe('There\'s no field "heading" in this block');
    expect(validateSection(fields, undefined).issues).toEqual([]);
  });

  it('nests no deeper than a block type allows', () => {
    const group = (inner: FieldDef[]): FieldDef => ({ uid: 'g', displayName: 'G', type: 'group', fields: inner });
    expect(validateSection([group([group([{ uid: 't', displayName: 'T', type: 'text' }])])], undefined).issues).toEqual([]);
    expect(validateSection([group([group([group([{ uid: 't', displayName: 'T', type: 'text' }])])])], undefined).issues[0]!.message)
      .toMatch(/nested at most/);
  });
});

describe('library blocks fields', () => {
  it('may be empty, but only one, at the top level', () => {
    expect(validateSchema([{ ...pages, blocks: [] }]).issues).toEqual([]);
    expect(validateSchema([{ ...pages, library: false, blocks: [] }]).issues.map(i => i.message)).toEqual(['Add at least one block type']);
    expect(validateSchema([pages, { ...pages, uid: 'more' }]).issues.map(i => [i.path, i.message])).toEqual([[[1, 'library'], 'Only one field can use the team’s sections']]);
    const nested: FieldDef = { uid: 'g', displayName: 'G', type: 'group', fields: [pages] };
    expect(validateSchema([nested]).issues.map(i => i.message)).toEqual(['Only a top-level blocks field can use the team’s sections']);
  });

  it('get the team’s sections put in, whatever they held', () => {
    const stale: FieldDef = { ...pages, blocks: [{ uid: 'old', displayName: 'Old', type: 'group', fields: [{ uid: 'x', displayName: 'X', type: 'text' }] }] };
    const local: FieldDef = { uid: 'local', displayName: 'Local', type: 'blocks', blocks: stale.type === 'blocks' ? stale.blocks : [] };
    const out = withLibrarySections([schema[0]!, stale, local], sections);
    expect(libraryField(out)?.blocks).toBe(sections);
    expect(out[2]).toBe(local);
    expect(withLibrarySections('not a schema', sections)).toBe('not a schema');
  });

  it('name pages by their title field, or else their section', () => {
    if (pages.type !== 'blocks') throw new Error();
    expect(pageTitle(pages, { _block: 'text', title: '  Background ' })).toBe('Background');
    expect(pageTitle(pages, { _block: 'text', title: '' })).toBe('Text');
    // A page whose section was removed: its usual title, if it has one.
    expect(pageTitle(pages, { _block: 'gone', title: ' Flood ' })).toBe('Flood (removed section "gone")');
    expect(pageTitle(pages, { _block: 'gone' })).toBe('Removed section "gone"');
  });

  it('validate each page against its section', () => {
    const errors = (values: object) => { const r = buildEntryValidator(schema).safeParse(values); return r.success ? {} : entryErrors(r.error); };
    expect(errors({ title: 'Report', pages: [{ _block: 'text', title: '', body: null }] })).toEqual({ 'pages.0.title': 'Required' });
    expect(errors({ title: 'Report', pages: [{ _block: 'key_facts', title: 'Facts', facts: [{ item: 'Budget', detail: '1M' }] }] })).toEqual({});
  });
});

describe('the default template of a flexible document', () => {
  const tpl = defaultTemplate('Report', 'title', schema);

  it('is valid against the schema', () => {
    const r = validateTemplate(tpl, schema);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it('starts each page on a new page, under its title, without field headings', () => {
    const values = {
      title: 'Annual report', client: 'Acme',
      pages: [
        { _block: 'text', title: 'Background', body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'It began.' }] }] } },
        { _block: 'key_facts', title: '', facts: [{ item: 'Budget', detail: '1M' }, { item: 'Team', detail: '4' }] },
        { _block: 'table', title: 'Costs', table: null, notes: 'To follow.' },
      ],
    };
    const nodes = resolveDocument(tpl, schema, values, 'pdf').nodes;
    const headings = nodes.filter(n => n.kind === 'heading').map(n => n.kind === 'heading' && [n.text, !!n.pageBreakBefore]);
    expect(headings).toEqual([['Annual report', false], ['Client', false], ['Background', true], ['Key facts', true], ['Costs', true]]);
    const table = nodes.find(n => n.kind === 'table');
    expect(table).toEqual({ kind: 'table', header: ['Item', 'Detail'], rows: [['Budget', '1M'], ['Team', '4']] });
    expect(nodes.some(n => n.kind === 'paragraph' && n.text === 'To follow.')).toBe(true);
    // The empty table prints nothing (no "Table" heading, no dash).
    expect(nodes.some(n => n.kind === 'paragraph' && n.text === '—')).toBe(false);
  });
});
describe('a fixed content type from a flexible entry', () => {
  const body = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'It began.' }] }] };
  const values = {
    title: 'Harbor bid', client: 'Acme',
    pages: [
      { _block: 'text', title: 'Background', body },
      { _block: 'key_facts', title: '', facts: [{ item: 'Budget', detail: '1M' }] },
      { _block: 'text', title: 'Background', body: null },
      { _block: 'gone', title: 'Old page' },
      { _block: 'text', title: 'Status', body: null },
    ],
  };

  it('keeps the fixed fields, and makes each page a group in a step of its own', () => {
    const shape = fixedShapeOf(schema, { steps: [{ title: 'Basics', fields: ['title', 'client', 'pages'] }] }, values);
    expect(shape.schema.map(f => [f.uid, f.displayName, f.type])).toEqual([
      ['title', 'Title', 'text'], ['client', 'Client', 'text'],
      ['background', 'Background', 'group'], ['key_facts', 'Key facts', 'group'], ['background_2', 'Background', 'group'],
      ['status_page', 'Status', 'group'],   // "status" is reserved
    ]);
    expect(shape.schema[3]).toMatchObject({ fields: [{ uid: 'facts' }] });   // no page title field
    expect(shape.formLayout.steps.map(s => [s.title, s.fields])).toEqual([
      ['Basics', ['title', 'client']], ['Background', ['background']], ['Key facts', ['key_facts']], ['Background', ['background_2']], ['Status', ['status_page']],
    ]);
    expect(shape.fields).toEqual({
      title: 'Harbor bid', client: 'Acme', background: { body }, key_facts: { facts: [{ item: 'Budget', detail: '1M' }] }, background_2: { body: null }, status_page: { body: null },
    });
    expect(shape.skipped).toEqual(['Old page (removed section "gone")']);
  });

  it('is a valid content type, and its values a valid entry of it', () => {
    const shape = fixedShapeOf(schema, undefined, values);
    expect(validateSchema(shape.schema).issues).toEqual([]);
    expect(validateFormLayout(shape.formLayout, shape.schema).issues).toEqual([]);
    expect(shape.formLayout.steps[0]).toEqual({ title: 'Details', fields: ['title', 'client'] });
    const r = buildEntryValidator(shape.schema, {}, { partial: true }).safeParse(shape.fields);
    expect(r.success).toBe(true);
  });

  it('puts pages past the step limit in the last step', () => {
    const many = { title: 'Long', pages: Array.from({ length: 25 }, (_, i) => ({ _block: 'text', title: `Part ${i + 1}`, body: null })) };
    const shape = fixedShapeOf(schema, undefined, many);
    expect(shape.formLayout.steps).toHaveLength(20);
    expect(shape.formLayout.steps.at(-1)!.fields).toEqual(['part_19', 'part_20', 'part_21', 'part_22', 'part_23', 'part_24', 'part_25']);
  });
});
