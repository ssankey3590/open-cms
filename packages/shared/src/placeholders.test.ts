import { describe, expect, it } from 'vitest';
import { resolveDocument } from './document';
import type { FieldDef } from './fields';
import { DEFAULT_PAGE, DEFAULT_THEME, validateTemplate, type TemplateBlock } from './templates';
import { removeFieldsFromTemplate } from './templateFieldRemoval';

// Placeholders ({{ path }} and {{ path | fallback }}) come from template text people type,
// and the server reads them when it checks templates, makes documents and takes removed
// fields out of templates. An unclosed one before a long run of spaces must not make the
// pattern backtrack for ages.
const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'body', displayName: 'Body', type: 'multiline' },
];
const values = { title: 'Apollo', body: '' };

const def = (layout: TemplateBlock[]) => ({ layout, theme: DEFAULT_THEME, page: DEFAULT_PAGE });
const textBlock = (text: string): TemplateBlock => ({ type: 'text', text });
const render = (text: string) => resolveDocument(def([textBlock(text)]), schema, values, 'pdf').nodes;
const warnings = (text: string) => validateTemplate(def([textBlock(text)]), schema).warnings.map(w => w.message);
const withoutBody = (text: string) => removeFieldsFromTemplate({ layout: [textBlock(text)], page: DEFAULT_PAGE }, schema, [['body']]).template.layout;

const SPACES = 50_000;
const msTaken = (f: () => unknown) => {
  const start = Date.now();
  f();
  return Date.now() - start;
};

describe('placeholders', () => {
  it('allow spaces inside the braces, around the path and the fallback', () => {
    expect(render('{{ title }}, {{title}}, {{  title  |  none  }}, {{ body | n/a }}, {{ body |}}.')).toEqual([
      { kind: 'paragraph', style: 'body', text: 'Apollo, Apollo, Apollo, n/a, .' },
    ]);
  });

  it('show what isn’t a field path in warnings as before', () => {
    expect(warnings('{{ nope }} {{ a b }} {{   }} {{ |x}} {{|x}}')).toEqual([
      'There\'s no field "nope"',
      '"{{a b}}" isn\'t a field path',
      '"{{ }}" isn\'t a field path',
      '"{{ }}" isn\'t a field path',
    ]);
  });

  it('come out of template text when their field is removed, spaces and all', () => {
    expect(withoutBody('{{ title }} and {{ body | none }}')).toEqual([textBlock('{{ title }} and')]);
  });

  it.each([
    ['an unclosed {{', '{{' + ' '.repeat(SPACES)],
    ['{{{{ and a letter', '{{{{z' + ' '.repeat(SPACES)],
  ])('are read quickly when %s comes before a long run of spaces', (_, text) => {
    expect(msTaken(() => render(text))).toBeLessThan(250);
    expect(msTaken(() => warnings(text))).toBeLessThan(250);
    expect(msTaken(() => withoutBody(text))).toBeLessThan(250);
  });
});
