import { describe, expect, it } from 'vitest';
import { checkDocxTags, docxData, docxGuide, printTag, readTag, type DocxTag } from './docxTemplates';
import type { FieldDef } from './fields';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text' },
  { uid: 'urgent', displayName: 'Urgent', type: 'boolean' },
  { uid: 'stage', displayName: 'Stage', type: 'select', options: { choices: [{ value: 'live', label: 'Live' }] } },
  { uid: 'tags', displayName: 'Tags', type: 'text', multiple: true },
  { uid: 'specs', displayName: 'Specs', type: 'group', fields: [{ uid: 'weight', displayName: 'Weight', type: 'number' }] },
  { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [{ uid: 'email', displayName: 'Email', type: 'text' }] },
  { uid: 'sections', displayName: 'Sections', type: 'blocks', blocks: [{ uid: 'quote', displayName: 'Quote', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'text' }] }] },
];

const tag = (t: string, children?: DocxTag[]): DocxTag => ({ tag: t, loop: !!children, children: children ?? [] });

describe('readTag', () => {
  it('reads paths and tests, and only the data\'s own keys', () => {
    const data = { a: { b: 2 }, s: 'Live' };
    expect(readTag('a.b', data)).toBe(2);
    expect(readTag('.', 'x')).toBe('x');
    expect(readTag('s=Live', data)).toBe(true);
    expect(readTag('s = Old', data)).toBe(false);
    expect(readTag('missing=x', data)).toBeUndefined();
    expect(readTag('constructor', data)).toBeUndefined();
    expect(readTag('a.__proto__', data)).toBeUndefined();
  });

  it('prints values as people read them', () => {
    expect([printTag(true), printTag(['a', 'b']), printTag(null), printTag({ x: 1 }), printTag(3)]).toEqual(['Yes', 'a, b', '', '', '3']);
  });
});

describe('docxData', () => {
  it('turns values into text, keeping lists, groups and blocks', () => {
    const data = docxData(schema, {
      title: 'T', stage: 'live', tags: ['a', ''], specs: { weight: 2 }, contacts: [{ email: 'e' }], sections: [{ _block: 'quote', text: 'q' }],
    }, {}, { title: 'Entry', locale: 'en-us', date: '2026-10-30' });
    expect(data).toEqual({
      title: 'T', urgent: false, stage: 'Live', tags: ['a'], specs: { weight: '2' }, contacts: [{ email: 'e' }], sections: [{ $block: 'quote', text: 'q' }],
      $title: 'Entry', $locale: 'en-us', $date: '2026-10-30',
    });
  });
});

describe('checkDocxTags', () => {
  it('follows loops into groups, lists and blocks', () => {
    expect(checkDocxTags([
      tag('title'), tag('$title'), tag('specs.weight'), tag('stage=Live', []),
      tag('contacts', [tag('email'), tag('title')]),
      tag('tags', [tag('.')]),
      tag('sections', [tag('$block=quote', [tag('text')])]),
    ], schema)).toEqual([]);
  });

  it('warns about what matches nothing', () => {
    expect(checkDocxTags([tag('nope'), tag('.'), tag('email'), tag('$block'), tag('specs.height')], schema).map(w => w.message)).toEqual([
      "{{nope}} doesn't match a field",
      '{{.}} only works inside a loop over a list',
      "{{email}} doesn't match a field",
      "{{$block}} doesn't match a field",
      "{{specs.height}} doesn't match a field",
    ]);
  });
});

describe('docxGuide', () => {
  it('lists every field, with loops for lists, groups and blocks', () => {
    expect(docxGuide('Brief', schema).map(l => `${'  '.repeat(l.depth)}${l.text}`)).toEqual([
      'Brief: {{$title}}',
      'Title: {{title}}',
      'Urgent: {{urgent}}',
      'Stage: {{stage}}',
      'Tags:', '{{#tags}}', '  • {{.}}', '{{/tags}}',
      'Weight: {{specs.weight}}',
      'Contacts:', '{{#contacts}}', '  Email: {{email}}', '{{/contacts}}',
      '{{#sections}}', '  {{#$block=quote}}', '    Quote', '    Text: {{text}}', '  {{/$block=quote}}', '{{/sections}}',
    ]);
  });
});