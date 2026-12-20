import { describe, expect, it } from 'vitest';
import { resolveDocument, type DocumentImages } from './document';
import { collectAssets } from './entries';
import type { FieldDef } from './fields';
import { renderHtml } from './renderHtml';
import { sanitizeRichText } from './richText';
import { DEFAULT_PAGE, DEFAULT_THEME, defaultTemplate, validateTemplate, type TemplateBlock } from './templates';

const IMG = 'a'.repeat(24);
const PDF = 'b'.repeat(24);
const DATA = 'data:image/png;base64,iVBORw0KGgo=';
const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'photo', displayName: 'Photo', type: 'asset', options: { kind: 'image' } },
  { uid: 'brochure', displayName: 'Brochure', type: 'asset' },
  { uid: 'body', displayName: 'Body', type: 'rich_text' },
];
const body = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Before' }] }, { type: 'image', attrs: { assetId: IMG, alt: 'Team' } }] };
const values = { title: 'Page', photo: IMG, brochure: PDF, body };
const images: DocumentImages = { [IMG]: { src: DATA, width: 800, height: 600, alt: 'Default alt' } };
const doc = (layout: TemplateBlock[], imgs = images) =>
  resolveDocument({ layout, theme: DEFAULT_THEME, page: DEFAULT_PAGE }, schema, values, 'pdf', '', { [PDF]: 'Brochure 2026' }, imgs);

describe('images in rich text', () => {
  it('are stored as an asset id and alt text only', () => {
    expect(sanitizeRichText({ type: 'doc', content: [{ type: 'image', attrs: { assetId: IMG, alt: 'x', src: 'https://evil.example/a.png', onerror: 'x' } }] }))
      .toEqual({ doc: { type: 'doc', content: [{ type: 'image', attrs: { assetId: IMG, alt: 'x' } }] } });
  });

  it('count as used assets, images only', () => {
    expect(collectAssets(schema, values)).toEqual([
      { path: 'photo', id: IMG, imagesOnly: true, kind: 'image' },
      { path: 'brochure', id: PDF, imagesOnly: false, kind: undefined },
      { path: 'body', id: IMG, imagesOnly: true, kind: 'image' },
    ]);
  });
});

describe('image blocks', () => {
  it('show an image field, at a width, with a caption', () => {
    expect(doc([{ type: 'image', path: 'photo', width: 50, caption: 'Our {{title}}' }]).nodes).toEqual([
      { kind: 'picture', assetId: IMG, src: DATA, width: 800, height: 600, alt: 'Default alt', widthPercent: 50, caption: 'Our Page' },
    ]);
  });

  it('show a file that isn\'t an image by its title, and emptyText when there\'s nothing', () => {
    expect(doc([{ type: 'image', path: 'brochure' }, { type: 'image', path: 'photo', emptyText: '—' }], {}).nodes).toEqual([
      { kind: 'paragraph', style: 'body', text: 'Brochure 2026' },
      { kind: 'paragraph', style: 'body', text: '—' },
    ]);
  });

  it('are what the default template uses for image fields', () => {
    const tpl = defaultTemplate('Page', 'title', schema);
    expect(tpl.layout).toContainEqual({ type: 'image', path: 'photo', emptyText: '—' });
    expect(validateTemplate(tpl, schema).warnings).toEqual([]);
    const r = validateTemplate({ layout: [{ type: 'image', path: 'title' }], theme: DEFAULT_THEME, page: DEFAULT_PAGE }, schema);
    expect(r.warnings).toEqual([{ path: [0], message: '"Title" isn\'t a file or diagram field' }]);
  });
});

describe('rendering images to HTML', () => {
  it('embeds data URIs, sized and captioned, and rich text images too', () => {
    const html = renderHtml(doc([{ type: 'image', path: 'photo', width: 50, caption: 'A <b>caption</b>' }, { type: 'richText', path: 'body' }]));
    expect(html).toContain(`<figure class="picture"><img src="${DATA}" alt="Default alt" style="width:50%"><figcaption class="caption">A &lt;b&gt;caption&lt;/b&gt;</figcaption></figure>`);
    expect(html).toContain(`<img src="${DATA}" alt="Team" style="width:100%">`);
    expect(html).toContain("img-src data:\">");
  });

  it('only loads URLs from the app\'s own public asset links, when allowed', () => {
    const at = (src: string) => doc([{ type: 'image', path: 'photo' }], { [IMG]: { src, width: 1, height: 1, alt: '' } });
    const own = 'https://cms.example/v1/assets/x/1/sig/a.png?w=1200';
    expect(renderHtml(at(own))).not.toContain('<img');   // no origin given: data URIs only
    const preview = renderHtml(at(own), { imageOrigin: 'https://cms.example' });
    expect(preview).toContain(`<img src="${own}"`);
    expect(preview).toContain("img-src data: https://cms.example\">");
    for (const bad of ['https://evil.example/x.png', 'javascript:alert(1)', 'https://cms.example/api/projects/1/assets/x/file', 'data:image/svg+xml;base64,PHN2Zz4=', `${own}" onerror="x`]) {
      expect(renderHtml(at(bad), { imageOrigin: 'https://cms.example' }), bad).not.toContain('<img');
    }
    expect(renderHtml(at(own), { imageOrigin: 'https://cms.example; script-src *' })).not.toContain('script-src');
  });

  it('leaves out rich text images it has no file for', () => {
    expect(renderHtml(doc([{ type: 'richText', path: 'body' }], {}))).not.toContain('<img');
  });
});
