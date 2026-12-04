import { describe, expect, it } from 'vitest';
import { resolveDocument } from './document';
import { blockTypesIn, buildEntryValidator, collectReferences, entryErrors, initialBlock, initialValues } from './entries';
import { resolveSchema, validateSchema, type FieldDef } from './fields';
import { diffSchemas } from './schemaDiff';
import { DEFAULT_PAGE, DEFAULT_THEME, defaultTemplate, validateTemplate } from './templates';

const sections: Extract<FieldDef, { type: 'blocks' }> = {
  uid: 'sections', displayName: 'Sections', type: 'blocks', required: true,
  blocks: [
    { uid: 'hero', displayName: 'Hero', type: 'group', fields: [
      { uid: 'heading', displayName: 'Heading', type: 'text', required: true },
      { uid: 'author', displayName: 'Author', type: 'reference', refTo: ['person'] },
    ] },
    { uid: 'quote', displayName: 'Quote', type: 'group', fields: [
      { uid: 'text', displayName: 'Text', type: 'multiline', required: true },
      { uid: 'rating', displayName: 'Rating', type: 'number' },
    ] },
  ],
};
const schema: FieldDef[] = [{ uid: 'title', displayName: 'Title', type: 'text', required: true }, sections];
const ID = 'c'.repeat(24);

describe('modular blocks schema', () => {
  it('is valid with distinct block types that each have fields', () => {
    expect(validateSchema(schema).issues).toEqual([]);
    const bad = validateSchema([{ ...sections, multiple: true, blocks: [sections.blocks[0]!, { ...sections.blocks[0]!, fields: [] }] }]).issues;
    expect(bad.map(i => [i.path, i.message])).toEqual([
      [[0, 'multiple'], 'A blocks field is always a list'],
      [[0, 'blocks', 1, 'uid'], 'Another block type here already uses "hero"'],
      [[0, 'blocks', 1, 'fields'], 'Add at least one field to the block'],
    ]);
  });

  it('can\'t nest blocks, or be part of a global field', () => {
    const nested: FieldDef = { ...sections, blocks: [{ uid: 'inner', displayName: 'Inner', type: 'group', fields: [{ ...sections, uid: 'deep' }] }] };
    expect(validateSchema([nested]).issues[0]!.message).toBe('A block can’t contain another blocks field');
    expect(validateSchema([sections], { isGlobalField: true }).issues[0]!.message).toBe('A global field can’t contain a blocks field');
  });

  it('resolves global fields inside block types', () => {
    const withGlobal: FieldDef = { ...sections, blocks: [{ uid: 'b', displayName: 'B', type: 'group', fields: [{ uid: 'addr', displayName: 'Address', type: 'global_field', globalFieldUid: 'address' }] }] };
    const [resolved] = resolveSchema([withGlobal], { address: { title: 'Address', schema: [{ uid: 'street', displayName: 'Street', type: 'text' }] } });
    expect(resolved).toMatchObject({ blocks: [{ fields: [{ uid: 'addr', type: 'group', fields: [{ uid: 'street' }] }] }] });
  });

  it('reports removed block types as breaking, and diffs fields inside block types', () => {
    const after: FieldDef = { ...sections, blocks: [{ ...sections.blocks[0]!, fields: [sections.blocks[0]!.fields[0]!] }] };
    expect(diffSchemas([sections], [after]).map(c => [c.path, c.breaking])).toEqual([
      ['Sections › Hero › Author', true],
      ['Sections', true],
    ]);
  });
});

describe('modular blocks values', () => {
  const v = buildEntryValidator(schema);
  const draft = buildEntryValidator(schema, {}, { partial: true });
  const errors = (validator: typeof v, values: object) => { const r = validator.safeParse(values); return r.success ? {} : entryErrors(r.error); };

  it('validates each block against its own type and keeps its type', () => {
    const values = { title: 'x', sections: [{ _block: 'quote', text: 'Hi', rating: 5, junk: 1 }, { _block: 'hero', heading: 'Welcome' }] };
    expect(v.parse(values)).toEqual({ title: 'x', sections: [{ _block: 'quote', text: 'Hi', rating: 5 }, { _block: 'hero', heading: 'Welcome' }] });
    expect(errors(v, { title: 'x', sections: [{ _block: 'hero' }, { _block: 'quote', text: 'ok', rating: 'five' }, { _block: 'video' }, 'nope'] })).toEqual({
      'sections.0.heading': 'Required',
      'sections.1.rating': 'Enter a number',
      'sections.2': 'This block type no longer exists; remove the block',
      'sections.3': 'Unknown block type',
    });
  });

  it('keeps blocks of a removed type in drafts, like a removed field\'s value', () => {
    const removed = { _block: 'video', url: 'https://example.com/v' };
    expect(draft.parse({ title: 'x', sections: [removed] })).toEqual({ title: 'x', sections: [removed] });
    expect(errors(draft, { title: 'x', sections: [{ _block: '$where' }] })).toEqual({ 'sections.0': 'Unknown block type' });
  });

  it('keeps only the removed types the entry already held, when told which', () => {
    const saved = { title: 'x', sections: [{ _block: 'video', url: 'v' }, { _block: 'hero', heading: 'Hi' }] };
    expect(blockTypesIn(saved)).toEqual(new Set(['video', 'hero']));
    expect(blockTypesIn(undefined)).toEqual(new Set());
    const kept = buildEntryValidator(schema, {}, { partial: true, keptBlockTypes: blockTypesIn(saved) });
    expect(errors(kept, { title: 'x', sections: [{ _block: 'video', url: 'v' }, { _block: 'banner' }] })).toEqual({ 'sections.1': 'Unknown block type' });
  });

  it('needs at least one block when required, except in drafts', () => {
    expect(errors(v, { title: 'x', sections: [] })).toEqual({ sections: 'Add at least one block' });
    expect(errors(v, { title: 'x' })).toEqual({ sections: 'Add at least one block' });
    expect(errors(draft, { title: 'x', sections: [{ _block: 'hero', heading: '' }] })).toEqual({});
  });

  it('starts empty, and new blocks start from their type\'s fields', () => {
    expect(initialValues(schema)).toEqual({ title: '', sections: [] });
    expect(initialBlock(sections, 'hero')).toEqual({ _block: 'hero', heading: '', author: '' });
  });

  it('collects references inside blocks', () => {
    expect(collectReferences(schema, { sections: [{ _block: 'quote' }, { _block: 'hero', author: ID }] })).toEqual([
      { path: 'sections.1.author', id: ID, refTo: ['person'] },
    ]);
  });
});

describe('modular blocks in documents', () => {
  const values = { title: 'Page', sections: [{ _block: 'hero', heading: 'Welcome' }, { _block: 'quote', text: 'Ship it', rating: 5 }] };

  it('lay out each block type its own way, with $block and equals', () => {
    const ir = resolveDocument({
      layout: [{
        type: 'repeat', path: 'sections', alias: 's', children: [
          { type: 'if', path: 's.$block', equals: 'hero', children: [{ type: 'heading', level: 2, text: '{{s.heading}}' }] },
          { type: 'if', path: 's.$block', equals: 'quote', children: [{ type: 'text', text: '“{{s.text}}” ({{s.rating}}/5, {{s.$block}})' }] },
        ],
      }],
      theme: DEFAULT_THEME, page: DEFAULT_PAGE,
    }, schema, values, 'pdf');
    expect(ir.nodes.map(n => ('text' in n ? n.text : n.kind))).toEqual(['Welcome', '“Ship it” (5/5, quote)']);
  });

  it('get a section per block type in the default template', () => {
    const tpl = defaultTemplate('Page', 'title', schema);
    expect(validateTemplate(tpl, schema).warnings).toEqual([]);
    const texts = resolveDocument(tpl, schema, values, 'pdf').nodes.map(n => ('text' in n ? n.text : n.kind));
    expect(texts).toEqual(['Page', 'Page', 'Sections', 'Hero', 'Heading', 'Welcome', 'Author', '—', 'Quote', 'Text', 'Ship it', 'Rating', '5']);
  });

  it('flag paths that misuse blocks', () => {
    const r = validateTemplate({ layout: [{ type: 'text', text: '{{sections.heading}} {{title.$block}}' }], theme: DEFAULT_THEME, page: DEFAULT_PAGE }, schema);
    expect(r.warnings.map(w => w.message)).toEqual([
      '"sections" holds a list; repeat over it to reach its items',
      '$block only works on a repeat alias, e.g. {{event.$block}}',
    ]);
  });
});
