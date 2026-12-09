import { describe, expect, it } from 'vitest';
import type { FieldDef } from './fields';
import { diffSchemas } from './schemaDiff';
import { DEFAULT_PAGE, defaultTemplate, type TemplateBlock } from './templates';
import { filledAtChain, removeFieldsFromTemplate } from './templateFieldRemoval';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'body', displayName: 'Body', type: 'multiline' },
  { uid: 'summary', displayName: 'Summary', type: 'rich_text' },
  { uid: 'photo', displayName: 'Photo', type: 'asset', options: { kind: 'image' } },
  { uid: 'address', displayName: 'Address', type: 'group', fields: [
    { uid: 'street', displayName: 'Street', type: 'text' },
    { uid: 'city', displayName: 'City', type: 'text' },
  ] },
  { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [
    { uid: 'name', displayName: 'Name', type: 'text' },
    { uid: 'email', displayName: 'Email', type: 'text' },
  ] },
  { uid: 'sections', displayName: 'Sections', type: 'blocks', blocks: [
    { uid: 'hero', displayName: 'Hero', fields: [{ uid: 'heading', displayName: 'Heading', type: 'text' }, { uid: 'tagline', displayName: 'Tagline', type: 'text' }] },
    { uid: 'quote', displayName: 'Quote', fields: [{ uid: 'heading', displayName: 'Heading', type: 'text' }] },
  ] },
] as FieldDef[];

const page = DEFAULT_PAGE;
const run = (layout: TemplateBlock[], removed: string[][], p = page) => removeFieldsFromTemplate({ layout, page: p }, schema, removed);

describe('removeFieldsFromTemplate', () => {
  it('drops blocks bound to a removed field, and the heading naming it just before', () => {
    const { template, used } = run([
      { type: 'heading', level: 2, text: 'Body' },
      { type: 'text', text: '{{body}}' },
      { type: 'heading', level: 2, text: 'Summary' },
      { type: 'richText', path: 'summary' },
      { type: 'image', path: 'photo' },
    ], [['body'], ['photo']]);
    expect(template.layout).toEqual([{ type: 'heading', level: 2, text: 'Summary' }, { type: 'richText', path: 'summary' }]);
    expect(used).toEqual([['body'], ['photo']]);
  });

  it('takes only the removed placeholders out of text that also prints other fields', () => {
    const { template } = run([{ type: 'text', text: 'From {{title}} at {{body}}' }, { type: 'heading', level: 3, text: '{{body | Notes}}' }], [['body']]);
    expect(template.layout).toEqual([{ type: 'text', text: 'From {{title}} at' }]);
  });

  it('removes a group with its fields, their headings and the group heading', () => {
    const layout = defaultTemplate('Page', 'title', schema.slice(0, 5)).layout;
    const { template, used } = run(layout, [['address']]);
    expect(template.layout.some(b => 'text' in b && /Address|Street|City|address/.test(b.text))).toBe(false);
    expect(template.layout.some(b => b.type === 'text' && b.text === '{{body}}')).toBe(true);
    expect(used).toEqual([['address']]);
  });

  it('follows repeat aliases into list items, and drops table columns of removed fields', () => {
    const { template } = run([
      { type: 'repeat', path: 'contacts', alias: 'c', children: [{ type: 'heading', level: 3, text: 'Email' }, { type: 'text', text: '{{c.email}}' }, { type: 'text', text: '{{c.name}}' }] },
      { type: 'table', path: 'contacts', alias: 'row', columns: [{ header: 'Name', text: '{{row.name}}' }, { header: 'Email', text: '{{row.email}}' }] },
    ], [['contacts', 'email']]);
    expect(template.layout).toEqual([
      { type: 'repeat', path: 'contacts', alias: 'c', children: [{ type: 'text', text: '{{c.name}}' }] },
      { type: 'table', path: 'contacts', alias: 'row', columns: [{ header: 'Name', text: '{{row.name}}' }] },
    ]);
  });

  it('drops a repeat over a removed list, and one left with nothing in it', () => {
    const { template } = run([
      { type: 'heading', level: 2, text: 'Contacts' },
      { type: 'repeat', path: 'contacts', alias: 'c', children: [{ type: 'text', text: '{{c.email}}' }] },
    ], [['contacts']]);
    expect(template.layout).toEqual([]);
    expect(run([{ type: 'repeat', path: 'contacts', alias: 'c', children: [{ type: 'text', text: '{{c.email}}' }] }], [['contacts', 'email']]).template.layout).toEqual([]);
  });

  it('drops fixed table rows whose values are all removed fields, and the table when none are left', () => {
    const table: TemplateBlock = { type: 'table', labelColumn: true, columns: [{ header: 'Field', text: '' }, { header: 'Value', text: '' }], rows: [['Street', '{{address.street}}'], ['City', '{{address.city}}']] };
    expect(run([table], [['address', 'city']]).template.layout).toEqual([{ ...table, rows: [['Street', '{{address.street}}']] }]);
    expect(run([table], [['address']]).template.layout).toEqual([]);
  });

  it('tells block types apart through "if $block equals"', () => {
    const layout: TemplateBlock[] = [{ type: 'repeat', path: 'sections', alias: 's', children: [
      { type: 'if', path: 's.$block', equals: 'hero', children: [{ type: 'heading', level: 3, text: 'Hero' }, { type: 'text', text: '{{s.heading}}' }, { type: 'text', text: '{{s.tagline}}' }] },
      { type: 'if', path: 's.$block', equals: 'quote', children: [{ type: 'text', text: '{{s.heading}}' }] },
      { type: 'text', text: 'Any: {{s.heading}}' },
    ] }];
    const { template, used } = run(layout, [['sections', 'hero', 'heading']]);
    expect(template.layout).toEqual([{ type: 'repeat', path: 'sections', alias: 's', children: [
      { type: 'if', path: 's.$block', equals: 'hero', children: [{ type: 'heading', level: 3, text: 'Hero' }, { type: 'text', text: '{{s.tagline}}' }] },
      { type: 'if', path: 's.$block', equals: 'quote', children: [{ type: 'text', text: '{{s.heading}}' }] },
      // The quote's heading still prints here.
      { type: 'text', text: 'Any: {{s.heading}}' },
    ] }]);
    expect(used).toEqual([['sections', 'hero', 'heading']]);
  });

  it('drops the "if" of a removed block type', () => {
    const { template } = run([{ type: 'repeat', path: 'sections', alias: 's', children: [
      { type: 'if', path: 's.$block', equals: 'hero', children: [{ type: 'text', text: '{{s.tagline}}' }] },
      { type: 'if', path: 's.$block', equals: 'quote', children: [{ type: 'text', text: '{{s.heading}}' }] },
    ] }], [['sections', 'hero']]);
    expect(template.layout).toEqual([{ type: 'repeat', path: 'sections', alias: 's', children: [
      { type: 'if', path: 's.$block', equals: 'quote', children: [{ type: 'text', text: '{{s.heading}}' }] },
    ] }]);
  });

  it('takes removed placeholders out of page headers, footers and captions', () => {
    const { template } = run([{ type: 'image', path: 'photo', caption: '{{body}}' }], [['body']], { ...page, header: { left: '{{body}}', right: '{{title}}' } });
    expect(template.layout).toEqual([{ type: 'image', path: 'photo', caption: '' }]);
    expect(template.page.header).toEqual({ left: '', right: '{{title}}' });
  });

  it('leaves a template that doesn\'t use the fields as it is', () => {
    const layout: TemplateBlock[] = [{ type: 'heading', level: 2, text: 'Body' }, { type: 'text', text: '{{title}}' }];
    expect(run(layout, [['body']])).toEqual({ template: { layout, page }, used: [] });
  });
});

describe('filledAtChain', () => {
  it('finds values through groups, lists and block types', () => {
    const values = { body: ' ', contacts: [{ name: 'A' }, { name: 'B', email: 'b@x.io' }], sections: [{ _block: 'quote', heading: 'Q' }] };
    expect(filledAtChain(values, schema, ['body'])).toBe(false);
    expect(filledAtChain(values, schema, ['contacts', 'email'])).toBe(true);
    expect(filledAtChain(values, schema, ['sections', 'hero', 'heading'])).toBe(false);
    expect(filledAtChain(values, schema, ['sections', 'quote', 'heading'])).toBe(true);
    expect(filledAtChain(values, schema, ['sections', 'quote'])).toBe(true);
  });
});

describe('diffSchemas', () => {
  it('gives the uid chain of each removed field and block type', () => {
    const after = schema.filter(f => f.uid !== 'body').map(f => (f.type === 'blocks' ? { ...f, blocks: [{ ...f.blocks[0]!, fields: f.blocks[0]!.fields.slice(1) }] } : f));
    const removed = diffSchemas(schema, after).filter(c => c.removed).map(c => c.removed);
    expect(removed).toEqual([['body'], ['sections', 'hero', 'heading'], ['sections', 'quote']]);
  });
});
