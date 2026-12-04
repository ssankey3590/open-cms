import { describe, expect, it } from 'vitest';
import { DEFAULT_PAGE, DEFAULT_THEME, renderHtml, resolveDocument, type FieldDef, type TemplateBlock } from '@opencms/shared';
import { documentViewPage } from './documentView';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'version', displayName: 'Version', type: 'text' },
  { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [{ uid: 'name', displayName: 'Name', type: 'text' }] },
];
const values = { title: 'Apollo', version: '', contacts: [{ name: 'Bo' }] };
const layout: TemplateBlock[] = [
  { type: 'text', text: '{{title}} {{version}}' },
  { type: 'if', path: 'version', children: [{ type: 'text', text: 'Beta' }] },
  { type: 'repeat', path: 'contacts', alias: 'c', children: [{ type: 'text', text: '{{c.name}}' }] },
];
const template = { layout, theme: DEFAULT_THEME, page: DEFAULT_PAGE };

describe('documentViewPage', () => {
  it('marks what can be clicked, and what waits to be filled in, for editing', () => {
    const page = documentViewPage(template, schema, values, 'Apollo', {}, {}, { print: false });
    expect(page.html).toContain('data-path="version"');
    expect(page.html).toContain('Add to Contacts');
    expect(page.paths).toContain('contacts.0.name');
  });

  it('shows in print view what the export prints, on its pages, with nothing to click', () => {
    const page = documentViewPage(template, schema, values, 'Apollo', {}, {}, { print: true });
    const exported = renderHtml(resolveDocument(template, schema, values, 'pdf', 'Apollo'));
    expect(page.html).toContain('<section class="sheet"');
    expect(page.html).not.toMatch(/data-path|class="slot|Add to/);
    expect(page.paths.size).toBe(0);
    const paragraphs = (html: string) => html.match(/<p>.*?<\/p>/g);
    expect(paragraphs(page.html)).toEqual(['<p>Apollo </p>', '<p>Bo</p>']);
    expect(paragraphs(page.html)).toEqual(paragraphs(exported));
  });
});
