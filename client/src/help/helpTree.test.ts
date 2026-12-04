import { describe, expect, it } from 'vitest';
import { renderHelpArticle } from './helpMarkdown';
import { buildHelpTree, findHelpNode, helpArticles, routeForSource, searchHelp, type HelpCategory } from './helpTree';

const files = {
  '../../../docs/help/index.md': '# Welcome\n\nStart with [signing in](01-getting-started/01-signing-in.md).',
  '../../../docs/help/01-getting-started/01-signing-in.md': '# Signing in\n\nUse your email.',
  '../../../docs/help/01-getting-started/02-finding-your-way.md': '# Finding your way\n\nSee [fields](../02-content-model/02-fields/) and [text](../02-content-model/02-fields/01-text.md#limits).',
  '../../../docs/help/02-content-model/index.md': '# The content model\n\nAbout content types.',
  '../../../docs/help/02-content-model/01-content-types.md': '# Content types\n\n![Builder](images/builder.png)',
  '../../../docs/help/02-content-model/02-fields/01-text.md': '# Text fields\n\n## Limits\n\nUp to 200 characters.',
  '../../../docs/help/02-content-model/02-fields/09-advanced/blocks.md': '# Modular blocks\n\nSections. <script>alert(1)</script>',
  '../../../docs/help/no-number.md': 'No heading here.',
};

const root = buildHelpTree(files);
const names = (c: HelpCategory): unknown[] => c.children.map(n => (n.kind === 'article' ? n.title : { [n.name]: names(n) }));

describe('the help tree', () => {
  it('nests categories to any depth, in number order, with names from index.md or the folder', () => {
    expect(root.intro?.title).toBe('Welcome');
    expect(names(root)).toEqual([
      { 'Getting started': ['Signing in', 'Finding your way'] },
      { 'The content model': ['Content types', { Fields: ['Text fields', { Advanced: ['Modular blocks'] }] }] },
      'No number',
    ]);
  });

  it('gives articles and categories paths without the number prefixes', () => {
    expect(helpArticles(root).map(a => a.path)).toEqual([
      '', 'getting-started/signing-in', 'getting-started/finding-your-way', 'content-model', 'content-model/content-types',
      'content-model/fields/text', 'content-model/fields/advanced/blocks', 'no-number',
    ]);
    const found = findHelpNode(root, 'content-model/fields/advanced/blocks');
    expect(found?.node).toMatchObject({ kind: 'article', title: 'Modular blocks' });
    expect(found?.trail.map(c => c.name)).toEqual(['Help', 'The content model', 'Fields', 'Advanced']);
    expect(findHelpNode(root, 'content-model/fields')?.node).toMatchObject({ kind: 'category', name: 'Fields' });
    expect(findHelpNode(root, 'content-model/nope')).toBeNull();
    expect(routeForSource(root, '02-content-model/index.md')).toBe('content-model');
  });

  it('searches titles and text, title matches first', () => {
    // Equal title matches keep reading order (a category's introduction first).
    expect(searchHelp(root, 'content').map(a => a.title)).toEqual(['The content model', 'Content types']);
    expect(searchHelp(root, 'sections')[0]?.title).toBe('Modular blocks');   // found in the text
    expect(searchHelp(root, 'email')[0]?.title).toBe('Signing in');
    expect(searchHelp(root, '  ')).toEqual([]);
  });
});

describe('rendering an article', () => {
  const article = (path: string) => helpArticles(root).find(a => a.path === path)!;

  it('turns links to other articles and folders into help routes', () => {
    const { html, broken } = renderHelpArticle(article('getting-started/finding-your-way'), root);
    expect(html).toContain('href="/help/content-model/fields"');
    expect(html).toContain('href="/help/content-model/fields/text#limits"');
    expect(broken).toEqual([]);
    expect(renderHelpArticle(article(''), root).html).toContain('href="/help/getting-started/signing-in"');
  });

  it('shows raw HTML as text and gives headings ids', () => {
    expect(renderHelpArticle(article('content-model/fields/advanced/blocks'), root).html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(renderHelpArticle(article('content-model/fields/text'), root).html).toContain('<h2 id="limits">Limits</h2>');
  });

  it('uses bundled images and reports what points at nothing', () => {
    const a = article('content-model/content-types');
    expect(renderHelpArticle(a, root, { '02-content-model/images/builder.png': '/assets/builder-abc.png' }).html).toContain('src="/assets/builder-abc.png"');
    expect(renderHelpArticle(a, root).broken).toEqual(['images/builder.png']);
    const bad = buildHelpTree({ 'docs/help/a.md': '# A\n\n[gone](missing.md) [web](https://example.com)' });
    const out = renderHelpArticle(helpArticles(bad)[0]!, bad);
    expect(out.broken).toEqual(['missing.md']);
    expect(out.html).toContain('href="https://example.com" target="_blank" rel="noopener noreferrer"');
  });
});
