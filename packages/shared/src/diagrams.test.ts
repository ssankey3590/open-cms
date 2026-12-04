import { describe, expect, it } from 'vitest';
import { diagramXmlProblem, looksLikeDrawio, DIAGRAM_LIMITS } from './diagrams';
import { resolveDocument } from './document';
import { renderHtml } from './renderHtml';
import { DIAGRAM_MARKER, docxData, docxGuide } from './docxTemplates';
import { buildEntryValidator, collectDiagrams, entryErrors, initialValues } from './entries';
import { validateSchema, type FieldDef } from './fields';
import { DEFAULT_PAGE, DEFAULT_THEME, defaultTemplate, validateTemplate, type TemplateBlock } from './templates';
import { generateTypes } from './typegen';
import { RICH_TEXT_LIMITS, isRichTextEmpty, richTextDiagrams, richTextPlain, sanitizeRichText } from './richText';

const XML = '<mxfile><diagram id="a" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>';
const ID = 'a'.repeat(64);
const flow: FieldDef = { uid: 'flow', displayName: 'Flow', type: 'diagram' };
const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  flow,
  { uid: 'steps', displayName: 'Steps', type: 'group', multiple: true, fields: [{ uid: 'chart', displayName: 'Chart', type: 'diagram' }] },
];

describe('diagram fields in a schema', () => {
  it('are a field type of their own, holding one diagram', () => {
    expect(validateSchema(schema).issues).toEqual([]);
    expect(validateSchema([{ ...flow, multiple: true }]).issues).toEqual([{ path: [0, 'multiple'], message: expect.stringContaining('one diagram') }]);
    expect(validateSchema([{ ...flow, options: {} }]).issues).not.toEqual([]);   // no options
  });
});

describe('diagram values', () => {
  const draft = buildEntryValidator(schema, {}, { partial: true });
  const full = buildEntryValidator(schema);

  it('recognize draw.io XML', () => {
    expect(looksLikeDrawio(XML)).toBe(true);
    expect(looksLikeDrawio('<?xml version="1.0" encoding="UTF-8"?>\n<!-- made by hand -->\n<mxGraphModel><root/></mxGraphModel>')).toBe(true);
    expect(looksLikeDrawio('<svg/>')).toBe(false);
    expect(diagramXmlProblem('x'.repeat(DIAGRAM_LIMITS.maxXmlLength + 1))).toMatch(/at most/);
  });

  it('are { xml }, keeping a well-formed render id and size, and empty as null', () => {
    const out = draft.parse({ title: 'T', flow: { xml: XML, id: ID, width: 120, height: 80, extra: 1 }, steps: [{ chart: XML }] });
    expect(out).toMatchObject({ flow: { xml: XML, id: ID, width: 120, height: 80 }, steps: [{ chart: { xml: XML } }] });
    expect(out.flow).not.toHaveProperty('extra');
    expect(draft.parse({ title: 'T', flow: { xml: XML, id: 'not-a-hash', width: 1, height: 1 } }).flow).toEqual({ xml: XML });
    expect(draft.parse({ title: 'T', flow: '' }).flow).toBeNull();
    expect(initialValues(schema).flow).toBeNull();
  });

  it('refuse anything that isn’t draw.io XML, and are required only outside drafts', () => {
    const bad = draft.safeParse({ flow: { xml: '<svg/>' }, steps: [{ chart: { svg: 1 } }] });
    expect(entryErrors(bad.error!)).toEqual({ flow: expect.stringContaining('draw.io'), 'steps.0.chart': expect.stringContaining('xml') });
    const required = buildEntryValidator([{ ...flow, required: true }]);
    expect(entryErrors(required.safeParse({ flow: null }).error!)).toEqual({ flow: 'Draw or import a diagram' });
    expect(full.safeParse({ title: 'T', flow: null }).success).toBe(true);
  });

  it('are collected with their paths, as the objects in the values', () => {
    const values = draft.parse({ title: 'T', flow: XML, steps: [{ chart: null }, { chart: XML }] });
    const found = collectDiagrams(schema, values);
    expect(found.map(d => d.path)).toEqual(['flow', 'steps.1.chart']);
    found[0]!.value.id = ID;
    expect((values.flow as { id: string }).id).toBe(ID);
  });
});

describe('diagrams in documents', () => {
  const tpl = (layout: TemplateBlock[]) => ({ layout, theme: DEFAULT_THEME, page: DEFAULT_PAGE });
  const values = { title: 'T', flow: { xml: XML, id: ID, width: 300, height: 200 }, steps: [] };
  const images = { [ID]: { src: 'data:image/png;base64,AA==', width: 300, height: 200, alt: '' } };

  it('print through an image block, by their render', () => {
    const doc = resolveDocument(tpl([{ type: 'image', path: 'flow', caption: 'The flow' }]), schema, values, 'pdf', 'T', {}, images);
    expect(doc.nodes).toEqual([{ kind: 'picture', assetId: ID, src: images[ID]!.src, width: 300, height: 200, alt: '', widthPercent: 100, caption: 'The flow' }]);
    const missing = resolveDocument(tpl([{ type: 'image', path: 'flow', emptyText: '—' }]), schema, { ...values, flow: null }, 'pdf');
    expect(missing.nodes).toEqual([{ kind: 'paragraph', style: 'body', text: '—' }]);
  });

  it('load from their signed URL in a browser preview', () => {
    const src = `https://cms.example/v1/diagrams/p/${ID}/sig.png`;
    const doc = resolveDocument(tpl([{ type: 'image', path: 'flow' }]), schema, values, 'pdf', 'T', {}, { [ID]: { ...images[ID]!, src } });
    expect(renderHtml(doc, { imageOrigin: 'https://cms.example' })).toContain(`<img src="${src}"`);
    expect(renderHtml(doc, { imageOrigin: 'https://other.example' })).not.toContain(src);
  });

  it('are in the default template, and warn when used as a placeholder', () => {
    expect(defaultTemplate('Plan', 'title', schema).layout).toContainEqual({ type: 'image', path: 'flow', emptyText: '—' });
    const { warnings } = validateTemplate(tpl([{ type: 'text', text: '{{flow}}' }, { type: 'image', path: 'flow' }, { type: 'image', path: 'title' }]), schema);
    expect(warnings.map(w => w.message)).toEqual([
      expect.stringContaining('is a diagram'),
      expect.stringContaining('isn\'t a file or diagram field'),
    ]);
  });

  it('fill a Word template placeholder with a marker the server swaps for the picture', () => {
    const data = docxData(schema, values, {}, { title: 'T', locale: 'en-us', date: '2026-11-01' });
    expect([...String(data.flow).matchAll(DIAGRAM_MARKER)].map(m => m[1])).toEqual([ID]);
    expect(docxData(schema, { ...values, flow: { xml: XML } }, {}, { title: 'T', locale: 'en-us', date: '' }).flow).toBe('');
    expect(docxGuide('Plan', schema).map(l => l.text)).toContain('{{flow}}');
  });

  it('are typed for the Delivery API', () => {
    const out = generateTypes({ project: 'P', contentTypes: [{ uid: 'plan', title: 'Plan', schema }], globalFields: [], locales: [] });
    expect(out).toContain('export interface Diagram {');
    expect(out).toMatch(/flow\?: Diagram \| null;/);
  });
});

describe('diagrams in rich text', () => {
  const body: FieldDef = { uid: 'body', displayName: 'Body', type: 'rich_text', required: true };
  const rich: FieldDef[] = [{ uid: 'title', displayName: 'Title', type: 'text', required: true }, body,
    { uid: 'parts', displayName: 'Parts', type: 'group', multiple: true, fields: [{ uid: 'notes', displayName: 'Notes', type: 'rich_text' }] }];
  const p = (t: string) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });
  const diagram = (attrs: object) => ({ type: 'diagram', attrs });
  const doc = (...content: object[]) => ({ type: 'doc', content });
  const draft = buildEntryValidator(rich, {}, { partial: true });
  const full = buildEntryValidator(rich);
  const errors = (values: object) => { const r = full.safeParse(values); return r.success ? {} : entryErrors(r.error); };

  it('are a node holding a diagram value, rebuilt like a diagram field’s', () => {
    const input = doc(p('Before'), diagram({ xml: XML, id: ID, width: 120, height: 80, src: 'https://evil.example/x.png' }), diagram({ xml: XML, id: 'nope', width: 1, height: 1 }));
    expect(sanitizeRichText(input)).toEqual({ doc: doc(p('Before'), diagram({ xml: XML, id: ID, width: 120, height: 80 }), diagram({ xml: XML })) });
    expect(sanitizeRichText(doc(diagram({ xml: '<svg/>' })))).toEqual({ error: expect.stringMatching(/^A diagram in the rich text: This isn’t a draw.io diagram/) });
    expect(sanitizeRichText(doc(diagram({})))).toEqual({ error: expect.stringContaining('A diagram is') });
    // In lists and quotes too, up to a limit.
    expect(sanitizeRichText(doc({ type: 'blockquote', content: [diagram({ xml: XML })] }))).toEqual({ doc: doc({ type: 'blockquote', content: [diagram({ xml: XML })] }) });
    const many = doc(...Array.from({ length: RICH_TEXT_LIMITS.maxDiagrams + 1 }, () => diagram({ xml: XML })));
    expect(sanitizeRichText(many)).toEqual({ error: `Rich text can hold at most ${RICH_TEXT_LIMITS.maxDiagrams} diagrams` });
  });

  it('fill in a rich text field on their own, and add no text', () => {
    const only = doc(diagram({ xml: XML }));
    expect(isRichTextEmpty(only)).toBe(false);
    expect(errors({ title: 'T', body: only })).toEqual({});
    expect(draft.parse({ title: 'T', body: only }).body).toEqual(only);
    expect(richTextPlain(doc(p('Text'), diagram({ xml: XML, id: ID, width: 1, height: 1 })))).toBe('Text');
    expect(errors({ title: 'T', body: doc(diagram({ xml: '<svg/>' })) })).toEqual({ body: expect.stringContaining('draw.io') });
  });

  it('are collected with the field’s path, as the objects in the values', () => {
    const values = { title: 'T', body: doc(p('x'), diagram({ xml: XML })), parts: [{ notes: doc({ type: 'bulletList', content: [{ type: 'listItem', content: [diagram({ xml: XML })] }] }) }] };
    const found = collectDiagrams(rich, values);
    expect(found.map(d => d.path)).toEqual(['body', 'parts.0.notes']);
    found[0]!.value.id = ID;
    expect((values.body.content[1] as { attrs: { id: string } }).attrs.id).toBe(ID);
    expect(richTextDiagrams(values.body)).toEqual([{ xml: XML, id: ID }]);
  });

  it('print as pictures in documents, by their render', () => {
    const images = { [ID]: { src: 'data:image/png;base64,AA==', width: 300, height: 200, alt: '' } };
    const values = { title: 'T', body: doc(p('Before'), diagram({ xml: XML, id: ID, width: 300, height: 200 }), diagram({ xml: XML })) };
    const ir = resolveDocument({ layout: [{ type: 'richText', path: 'body' }], theme: DEFAULT_THEME, page: DEFAULT_PAGE }, rich, values, 'pdf', 'T', {}, images);
    // The diagram without a render prints nothing, like a missing image.
    expect(ir.nodes).toEqual([{ kind: 'rich', blocks: [
      { type: 'paragraph', runs: [{ text: 'Before' }] },
      { type: 'image', assetId: ID, alt: '', src: images[ID]!.src, width: 300, height: 200 },
    ] }]);
    expect(renderHtml(ir)).toContain(`<img src="${images[ID]!.src}" alt=""`);
  });

  it('fill a Word template’s rich text placeholder with a line holding the picture’s marker', () => {
    const values = { title: 'T', body: doc(p('Before'), diagram({ xml: XML, id: ID, width: 300, height: 200 }), diagram({ xml: XML }), p('After')) };
    const data = docxData(rich, values, {}, { title: 'T', locale: 'en-us', date: '' });
    expect(String(data.body).split('\n')).toEqual(['Before', String(data.body).split('\n')[1], 'After']);
    expect([...String(data.body).matchAll(DIAGRAM_MARKER)].map(m => m[1])).toEqual([ID]);
  });

  it('are typed for the Delivery API like diagram fields', () => {
    const out = generateTypes({ project: 'P', contentTypes: [{ uid: 'page', title: 'Page', schema: rich }], globalFields: [], locales: [] });
    expect(out).toContain("| { type: 'diagram'; attrs: Diagram };");
  });
});
