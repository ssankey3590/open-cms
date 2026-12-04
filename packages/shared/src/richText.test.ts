import { describe, expect, it } from 'vitest';
import { resolveDocument } from './document';
import { buildEntryValidator, entryErrors, initialValues } from './entries';
import { validateSchema, type FieldDef } from './fields';
import { renderHtml } from './renderHtml';
import { isRichTextEmpty, richTextPlain, sanitizeRichText, type RichTextDoc } from './richText';
import { DEFAULT_PAGE, DEFAULT_THEME, defaultTemplate, validateTemplate } from './templates';

const text = (t: string, marks?: object[]) => ({ type: 'text', text: t, ...(marks && { marks }) });
const p = (...content: object[]) => ({ type: 'paragraph', content });
const doc = (...content: object[]) => ({ type: 'doc', content }) as RichTextDoc;

describe('sanitizeRichText', () => {
  it('keeps allowed content and rebuilds it without extra properties', () => {
    const input = doc(
      { type: 'heading', attrs: { level: 2, textAlign: 'center' }, content: [text('Intro')] },
      p(text('Bold', [{ type: 'bold' }, { type: 'bold' }]), { type: 'hardBreak' }, text('link', [{ type: 'link', attrs: { href: 'https://opencms.dev', target: '_blank', onclick: 'x' } }])),
      { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [p(text('one'))] }] },
      { type: 'blockquote', content: [p(text('quoted'))] },
    );
    expect(sanitizeRichText(input)).toEqual({
      doc: doc(
        { type: 'heading', attrs: { level: 2 }, content: [text('Intro')] },
        p(text('Bold', [{ type: 'bold' }]), { type: 'hardBreak' }, text('link', [{ type: 'link', attrs: { href: 'https://opencms.dev' } }])),
        { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [p(text('one'))] }] },
        { type: 'blockquote', content: [p(text('quoted'))] },
      ),
    });
  });

  it('drops unsafe links and unknown marks, but keeps the text', () => {
    const r = sanitizeRichText(doc(p(
      text('click', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }, { type: 'highlight' }]),
      text('data', [{ type: 'link', attrs: { href: 'data:text/html,<script>' } }]),
    )));
    expect(r).toEqual({ doc: doc(p(text('click'), text('data'))) });
  });

  it('refuses content the editor doesn\'t produce', () => {
    for (const node of [{ type: 'html', text: '<script>' }, { type: 'codeBlock' }, { type: 'iframe' }]) {
      expect(sanitizeRichText(doc(node))).toEqual({ error: expect.stringMatching(/Unsupported content/) });
    }
    // Images are assets by id, never URLs.
    expect(sanitizeRichText(doc({ type: 'image', attrs: { src: 'http://evil.example/x.png' } }))).toEqual({ error: 'An image in the rich text has no file' });
    expect(sanitizeRichText({ type: 'paragraph' })).toEqual({ error: 'Not a rich text document' });
    expect(sanitizeRichText(doc(p({ type: 'text', text: 'x'.repeat(100_001) })))).toEqual({ error: 'The text is too long' });
  });

  it('clamps heading levels and list starts', () => {
    const r = sanitizeRichText(doc({ type: 'heading', attrs: { level: 1 }, content: [text('H')] }, { type: 'orderedList', attrs: { start: -5 }, content: [] }));
    expect(r).toEqual({ doc: doc({ type: 'heading', attrs: { level: 2 }, content: [text('H')] }, { type: 'orderedList', attrs: { start: 1 }, content: [] }) });
  });
});

describe('rich text fields', () => {
  const body: FieldDef = { uid: 'body', displayName: 'Body', type: 'rich_text', required: true };
  const schema: FieldDef[] = [{ uid: 'title', displayName: 'Title', type: 'text', required: true }, body];

  it('can\'t be multiple', () => {
    expect(validateSchema([{ ...body, multiple: true }]).issues[0]!.message).toMatch(/can’t hold multiple values/);
  });

  it('start empty, store empty documents as null, and count as required only with text or pictures', () => {
    expect(initialValues(schema)).toEqual({ title: '', body: null });
    const v = buildEntryValidator(schema);
    const errors = (values: object) => { const r = v.safeParse(values); return r.success ? {} : entryErrors(r.error); };
    expect(errors({ title: 'x', body: doc(p()) })).toEqual({ body: 'Required' });
    expect(errors({ title: 'x', body: doc(p(text('hi'))) })).toEqual({});
    // A picture on its own is content too (it used to be stored as null).
    const picture = doc({ type: 'image', attrs: { assetId: 'a'.repeat(24), alt: '' } });
    expect(errors({ title: 'x', body: picture })).toEqual({});
    expect(buildEntryValidator(schema, {}, { partial: true }).parse({ title: 'x', body: picture })).toEqual({ title: 'x', body: picture });
    expect(buildEntryValidator(schema, {}, { partial: true }).parse({ title: 'x', body: doc(p()) })).toEqual({ title: 'x', body: null });
    expect(errors({ title: 'x', body: '<b>html</b>' })).toEqual({ body: 'Not a rich text document' });
  });

  it('read as plain text', () => {
    const d = doc(p(text('One'), { type: 'hardBreak' }, text('two')), { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('three'))] }] });
    expect(richTextPlain(d)).toBe('One\ntwo\nthree');
    expect(isRichTextEmpty(doc(p(), p(text('  '))))).toBe(true);
  });

  it('keep their formatting in documents, escaped', () => {
    const values = {
      title: 'x',
      body: doc(
        p(text('<script>alert(1)</script>', [{ type: 'bold' }]), text(' see '), text('site', [{ type: 'link', attrs: { href: 'https://a.example/?q=1&r=2' } }])),
        { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('item'))] }] },
      ),
    };
    const ir = resolveDocument(defaultTemplate('Page', 'title', schema), schema, values, 'pdf');
    expect(ir.nodes.at(-1)).toMatchObject({ kind: 'rich' });
    const html = renderHtml(ir);
    expect(html).toContain('<strong>&lt;script&gt;alert(1)&lt;/script&gt;</strong>');
    expect(html).toContain('<a href="https://a.example/?q=1&amp;r=2" rel="noopener noreferrer">site</a>');
    expect(html).toContain('<ul><li><p>item</p></li></ul>');
    expect(html).not.toMatch(/<script/);

    // A plain placeholder gives the text without formatting.
    const plain = resolveDocument({ layout: [{ type: 'text', text: '{{body}}' }], theme: DEFAULT_THEME, page: DEFAULT_PAGE }, schema, values, 'pdf');
    expect(plain.nodes).toEqual([{ kind: 'paragraph', style: 'body', text: '<script>alert(1)</script> see site\nitem' }]);
  });

  it('are what a rich text template block takes', () => {
    const r = validateTemplate({ layout: [{ type: 'richText', path: 'title' }, { type: 'richText', path: 'body' }], theme: DEFAULT_THEME, page: DEFAULT_PAGE }, schema);
    expect(r.warnings).toEqual([{ path: [0], message: '"Title" isn\'t a rich text or Markdown field' }]);
  });
});
