// Checks the real articles in docs/help: every link between articles and every image
// points at something, every category has something in it, and titles are set.
import { describe, expect, it } from 'vitest';
import { HELP_IMAGES, HELP_TREE } from './helpContent';
import { renderHelpArticle } from './helpMarkdown';
import { helpArticles, type HelpCategory } from './helpTree';

describe('the help articles in docs/help', () => {
  const articles = helpArticles(HELP_TREE);

  it('exist, with a home page and a title each', () => {
    expect(HELP_TREE.intro?.title).toBeTruthy();
    expect(articles.length).toBeGreaterThan(10);
    for (const a of articles) expect(a.markdown, a.file).toMatch(/^# \S/m);
  });

  it('link only to articles, folders and images that exist', () => {
    const broken = articles.flatMap(a => renderHelpArticle(a, HELP_TREE, HELP_IMAGES).broken.map(href => `${a.file}: ${href}`));
    expect(broken).toEqual([]);
  });

  it('have no empty categories', () => {
    const empty: string[] = [];
    const walk = (c: HelpCategory) => c.children.forEach(child => {
      if (child.kind === 'category') {
        if (child.children.length === 0) empty.push(child.dir);
        walk(child);
      }
    });
    walk(HELP_TREE);
    expect(empty).toEqual([]);
  });
});
