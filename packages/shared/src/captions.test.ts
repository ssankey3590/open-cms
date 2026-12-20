import { describe, expect, it } from 'vitest';
import { CAPTION_MAX_LENGTH, assetIdOf, assetValue, captionOf, cleanAssetValue, cleanCaption } from './captions';
import { resolveDocument, type DocumentImages } from './document';
import { buildEntryValidator, collectAssets, entryErrors } from './entries';
import type { FieldDef } from './fields';
import { MarkdownMedia, markdownData, printMarkdownTag, renderMarkdown } from './markdown';
import { renderHtml } from './renderHtml';
import { richTextToIR, sanitizeRichText, type RichTextDoc } from './richText';
import { DEFAULT_PAGE, DEFAULT_THEME, type TemplateBlock } from './templates';
import { generateTypes } from './typegen';
import { compareValues } from './versionCompare';

const IMG = 'a'.repeat(24);
const OTHER = 'c'.repeat(24);
const ID = 'd'.repeat(64);
const XML = '<mxGraphModel><root><mxCell id="0"/></root></mxGraphModel>';
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'photo', displayName: 'Photo', type: 'asset', options: { kind: 'image' } },
  { uid: 'gallery', displayName: 'Gallery', type: 'asset', multiple: true, options: { kind: 'image' } },
  { uid: 'flow', displayName: 'Flow', type: 'diagram' },
  { uid: 'body', displayName: 'Body', type: 'rich_text' },
];
const draft = buildEntryValidator(schema, {}, { partial: true });
const full = buildEntryValidator(schema);
const errors = (values: object, v = draft) => { const r = v.safeParse(values); return r.success ? {} : entryErrors(r.error); };
const doc = (...content: object[]): RichTextDoc => ({ type: 'doc', content } as RichTextDoc);
const images: DocumentImages = {
  [IMG]: { src: PNG, width: 40, height: 30, alt: 'harbor' },
  [ID]: { src: PNG, width: 120, height: 80, alt: '' },
};
const tpl = (layout: TemplateBlock[]) => ({ layout, theme: DEFAULT_THEME, page: DEFAULT_PAGE });

describe('captions', () => {
  it('are one line of text, trimmed, up to a limit', () => {
    expect(cleanCaption('  The pier\n at dawn  ')).toEqual({ caption: 'The pier at dawn' });
    expect(cleanCaption(undefined)).toEqual({ caption: '' });
    expect(cleanCaption(null)).toEqual({ caption: '' });
    expect(cleanCaption(3)).toEqual({ error: 'A caption is text' });
    expect(cleanCaption('x'.repeat(CAPTION_MAX_LENGTH))).toEqual({ caption: 'x'.repeat(CAPTION_MAX_LENGTH) });
    expect(cleanCaption('x'.repeat(CAPTION_MAX_LENGTH + 1))).toEqual({ error: `A caption can be at most ${CAPTION_MAX_LENGTH} characters` });
  });

  it('are read from any value that has one', () => {
    expect(captionOf({ assetId: IMG, caption: 'Pier' })).toBe('Pier');
    expect(captionOf({ xml: XML, caption: 'Flow' })).toBe('Flow');
    expect(captionOf(IMG)).toBe('');
    expect(captionOf(null)).toBe('');
  });
});

describe('image values with captions', () => {
  it('are the asset id, or { assetId, caption } when there is a caption', () => {
    expect(assetIdOf(IMG)).toBe(IMG);
    expect(assetIdOf({ assetId: IMG, caption: 'Pier' })).toBe(IMG);
    expect(assetIdOf({ id: IMG })).toBeNull();
    expect(assetValue(IMG, 'Pier')).toEqual({ assetId: IMG, caption: 'Pier' });
    expect(assetValue(IMG, '')).toBe(IMG);
    expect(cleanAssetValue({ assetId: IMG, caption: ' Pier ', url: 'https://evil.example' })).toEqual({ value: { assetId: IMG, caption: 'Pier' } });
    expect(cleanAssetValue({ assetId: IMG, caption: '  ' })).toEqual({ value: IMG });
    expect(cleanAssetValue('nope')).toEqual({ error: 'Choose a file' });
  });

  it('are saved cleaned, single or in lists, and the id alone without a caption', () => {
    const out = draft.parse({
      title: 'T', photo: { assetId: IMG, caption: '  The pier ' },
      gallery: [IMG, { assetId: OTHER, caption: 'Ferry' }, { assetId: IMG, caption: '' }],
    });
    expect(out.photo).toEqual({ assetId: IMG, caption: 'The pier' });
    expect(out.gallery).toEqual([IMG, { assetId: OTHER, caption: 'Ferry' }, IMG]);
    expect(draft.parse({ title: 'T', photo: IMG }).photo).toBe(IMG);
    expect(draft.parse({ title: 'T', photo: '' }).photo).toBe('');
    expect(draft.parse({ title: 'T', gallery: ['', IMG] }).gallery).toEqual(['', IMG]);
  });

  it('refuse a caption that is too long, or a value without a file', () => {
    expect(errors({ title: 'T', photo: { assetId: IMG, caption: 'x'.repeat(CAPTION_MAX_LENGTH + 1) } }))
      .toEqual({ photo: `A caption can be at most ${CAPTION_MAX_LENGTH} characters` });
    expect(errors({ title: 'T', photo: { caption: 'Pier' }, gallery: [{ assetId: 'x' }] })).toEqual({ photo: 'Choose a file', 'gallery.0': 'Choose a file' });
    expect(errors({ title: 'T', gallery: [''] }, full)).toEqual({ 'gallery.0': 'Choose a file' });
    const required = buildEntryValidator([{ uid: 'photo', displayName: 'Photo', type: 'asset', required: true }]);
    expect(errors({ photo: '' }, required)).toEqual({ photo: 'Required' });
    expect(errors({ photo: { assetId: IMG, caption: 'Pier' } }, required)).toEqual({});
  });

  it('count as used assets', () => {
    expect(collectAssets(schema, { photo: { assetId: IMG, caption: 'Pier' }, gallery: [OTHER, { assetId: IMG, caption: 'x' }] }).map(a => [a.path, a.id]))
      .toEqual([['photo', IMG], ['gallery.0', OTHER], ['gallery.1', IMG]]);
  });

  it('show their caption when versions are compared', () => {
    const names = { assets: { [IMG]: 'harbor.png' } };
    expect(compareValues(schema, { photo: IMG }, { photo: { assetId: IMG, caption: 'The pier' } }, names))
      .toEqual([{ path: 'photo', label: 'Photo', kind: 'changed', before: 'harbor.png', after: 'harbor.png — The pier' }]);
    expect(compareValues(schema, { flow: { xml: XML } }, { flow: { xml: XML, caption: 'Onboarding' } }, names))
      .toEqual([{ path: 'flow', label: 'Flow', kind: 'changed', before: 'Diagram', after: 'Diagram — Onboarding' }]);
  });
});

describe('diagram values with captions', () => {
  it('keep their caption, cleaned, and refuse one that is too long', () => {
    expect(draft.parse({ title: 'T', flow: { xml: XML, caption: ' How it works ' } }).flow).toEqual({ xml: XML, caption: 'How it works' });
    expect(draft.parse({ title: 'T', flow: { xml: XML, caption: '' } }).flow).toEqual({ xml: XML });
    expect(errors({ title: 'T', flow: { xml: XML, caption: 'x'.repeat(CAPTION_MAX_LENGTH + 1) } })).toEqual({ flow: `A caption can be at most ${CAPTION_MAX_LENGTH} characters` });
  });
});

describe('pictures in rich text with captions', () => {
  it('keep their caption, cleaned, and refuse one that is too long', () => {
    const input = doc(
      { type: 'image', attrs: { assetId: IMG, alt: 'Pier', caption: ' The pier ' } },
      { type: 'image', attrs: { assetId: IMG, alt: 'Pier', caption: '' } },
      { type: 'diagram', attrs: { xml: XML, caption: 'How it works' } },
    );
    expect(sanitizeRichText(input)).toEqual({ doc: doc(
      { type: 'image', attrs: { assetId: IMG, alt: 'Pier', caption: 'The pier' } },
      { type: 'image', attrs: { assetId: IMG, alt: 'Pier' } },
      { type: 'diagram', attrs: { xml: XML, caption: 'How it works' } },
    ) });
    expect(sanitizeRichText(doc({ type: 'image', attrs: { assetId: IMG, caption: 'x'.repeat(CAPTION_MAX_LENGTH + 1) } })))
      .toEqual({ error: `An image in the rich text: A caption can be at most ${CAPTION_MAX_LENGTH} characters` });
    expect(sanitizeRichText(doc({ type: 'diagram', attrs: { xml: XML, caption: 'x'.repeat(CAPTION_MAX_LENGTH + 1) } })))
      .toEqual({ error: `A diagram in the rich text: A caption can be at most ${CAPTION_MAX_LENGTH} characters` });
  });

  it('carry their caption into documents', () => {
    expect(richTextToIR(doc(
      { type: 'image', attrs: { assetId: IMG, alt: 'Pier', caption: 'The pier' } },
      { type: 'diagram', attrs: { xml: XML, id: ID, width: 1, height: 1, caption: 'How it works' } },
      { type: 'image', attrs: { assetId: IMG, alt: '' } },
    ))).toEqual([
      { type: 'image', assetId: IMG, alt: 'Pier', caption: 'The pier' },
      { type: 'image', assetId: ID, alt: '', caption: 'How it works' },
      { type: 'image', assetId: IMG, alt: '' },
    ]);
  });
});

describe('captions in documents', () => {
  const values = {
    title: 'Harbor', photo: { assetId: IMG, caption: 'The pier' }, gallery: [IMG],
    flow: { xml: XML, id: ID, width: 120, height: 80, caption: 'How it works' },
    body: doc({ type: 'image', attrs: { assetId: IMG, alt: 'Pier', caption: 'At dawn' } }),
  };
  const resolve = (layout: TemplateBlock[], v: Record<string, unknown> = values) => resolveDocument(tpl(layout), schema, v, 'pdf', 'T', {}, images);

  it('are printed under the picture, in place of the template\'s caption', () => {
    expect(resolve([{ type: 'image', path: 'photo', caption: 'Figure {{title}}' }, { type: 'image', path: 'flow' }, { type: 'repeat', path: 'gallery', alias: 'shot', children: [{ type: 'image', path: 'shot', caption: 'Figure {{title}}' }] }]).nodes).toEqual([
      { kind: 'picture', assetId: IMG, src: PNG, width: 40, height: 30, alt: 'harbor', widthPercent: 100, caption: 'The pier' },
      { kind: 'picture', assetId: ID, src: PNG, width: 120, height: 80, alt: '', widthPercent: 100, caption: 'How it works' },
      { kind: 'picture', assetId: IMG, src: PNG, width: 40, height: 30, alt: 'harbor', widthPercent: 100, caption: 'Figure Harbor' },
    ]);
  });

  it('show in HTML as the figure\'s caption, in rich text too', () => {
    const html = renderHtml(resolve([{ type: 'image', path: 'photo' }, { type: 'richText', path: 'body' }]));
    expect(html).toContain(`<figure class="picture"><img src="${PNG}" alt="harbor" style="width:100%"><figcaption class="caption">The pier</figcaption></figure>`);
    expect(html).toContain(`<figure class="picture"><img src="${PNG}" alt="Pier" style="width:100%"><figcaption class="caption">At dawn</figcaption></figure>`);
  });

  it('make a picture a <figure> with a <figcaption> in Markdown; pictures without one stay plain', () => {
    const media = new MarkdownMedia('T_images');
    const out = renderMarkdown(resolve([
      { type: 'image', path: 'photo' }, { type: 'image', path: 'flow' }, { type: 'repeat', path: 'gallery', alias: 'shot', children: [{ type: 'image', path: 'shot' }] }, { type: 'richText', path: 'body' },
    ]), media);
    expect(out).toBe([
      '<figure>\n\n![harbor](T_images/image-1.png)\n\n<figcaption>The pier</figcaption>\n</figure>',
      '<figure>\n\n![Diagram](T_images/diagram-1.png)\n\n<figcaption>How it works</figcaption>\n</figure>',
      '![harbor](T_images/image-1.png)',
      '<figure>\n\n![Pier](T_images/image-1.png)\n\n<figcaption>At dawn</figcaption>\n</figure>',
    ].join('\n\n') + '\n');
  });

  it('make pictures and diagrams in Markdown templates figures too', () => {
    const media = new MarkdownMedia('H_images');
    const data = markdownData(schema, values, {}, { title: 'T', locale: 'en-us', date: '' }, images, media);
    expect(printMarkdownTag(data.photo)).toBe('<figure>\n\n![harbor](H_images/image-1.png)\n\n<figcaption>The pier</figcaption>\n</figure>');
    expect(printMarkdownTag(data.flow)).toBe('<figure>\n\n![Flow](H_images/diagram-1.png)\n\n<figcaption>How it works</figcaption>\n</figure>');
    expect(printMarkdownTag(data.gallery)).toBe('![harbor](H_images/image-1.png)');
  });
});

describe('captions in the Delivery API types', () => {
  it('are on every image, diagram and rich text picture', () => {
    const out = generateTypes({ project: 'P', contentTypes: [{ uid: 'page', title: 'Page', schema }], globalFields: [], locales: [] });
    expect(out).toMatch(/export interface Asset \{[\s\S]*?\n {2}caption: string;\n\}/);
    expect(out).toMatch(/export interface Diagram \{[^}]*\n {2}caption: string;/);
    expect(out).toContain("| { type: 'image'; attrs: { assetId: string; alt: string; caption?: string; url?: string; width?: number; height?: number } }");
  });
});
