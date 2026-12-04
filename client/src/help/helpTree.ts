// Help articles: Markdown files under docs/help/, organized in folders (categories)
// that nest to any depth. Built into the app, so no API is involved.
//
//   docs/help/index.md                              the help home page
//   docs/help/02-content-model/index.md             a category's introduction (optional)
//   docs/help/02-content-model/02-fields/01-text.md an article in a subcategory
//
// A number prefix ("02-") orders folders and files and is left out of URLs and names:
// that article's page is /help/content-model/fields/text. An article's title is its
// first "# " heading; a category's name is its index.md's, else made from the folder name.

export interface HelpArticle {
  kind: 'article';
  path: string;        // route path under /help, e.g. 'content-model/fields/text'
  file: string;        // source path under docs/help, e.g. '02-content-model/02-fields/01-text.md'
  title: string;
  markdown: string;
  text: string;        // plain text, for search
}

export interface HelpCategory {
  kind: 'category';
  path: string;        // '' for the root
  dir: string;         // source folder under docs/help ('' for the root)
  name: string;
  intro: HelpArticle | null;   // its index.md
  children: HelpNode[];
}

export type HelpNode = HelpArticle | HelpCategory;

const ROOT_MARKER = 'docs/help/';

// '02-content-model' → { order: 2, slug: 'content-model' }
function parseSegment(segment: string): { order: number; slug: string } {
  const m = /^(\d+)-(.+)$/.exec(segment);
  return m ? { order: Number(m[1]), slug: m[2]! } : { order: Number.POSITIVE_INFINITY, slug: segment };
}

const humanize = (slug: string) => {
  const s = slug.replace(/[-_]+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const firstHeading = (markdown: string) => /^#\s+(.+?)\s*#*\s*$/m.exec(markdown)?.[1]?.trim();

// Markdown reduced to words, for search.
export const plainText = (markdown: string) => markdown
  .replace(/```[\s\S]*?```/g, ' ')
  .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/[#>*_`|~-]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

// The part of a file path after docs/help/ (glob keys are relative, e.g. '../../../docs/help/x.md').
export const helpSourcePath = (key: string) => {
  const at = key.indexOf(ROOT_MARKER);
  return at === -1 ? key.replace(/^\/+/, '') : key.slice(at + ROOT_MARKER.length);
};

const routeOf = (sourceSegments: string[]) => sourceSegments.map(s => parseSegment(s).slug).join('/');

// The tree for a set of files: { 'docs/help/…/x.md': markdown }.
export function buildHelpTree(files: Record<string, string>): HelpCategory {
  const root: HelpCategory = { kind: 'category', path: '', dir: '', name: 'Help', intro: null, children: [] };
  const orders = new Map<HelpNode, { order: number; slug: string }>();

  const categoryAt = (dirSegments: string[]): HelpCategory => {
    let node = root;
    dirSegments.forEach((segment, i) => {
      const dir = dirSegments.slice(0, i + 1).join('/');
      let child = node.children.find((c): c is HelpCategory => c.kind === 'category' && c.dir === dir);
      if (!child) {
        const parsed = parseSegment(segment);
        child = { kind: 'category', path: routeOf(dirSegments.slice(0, i + 1)), dir, name: humanize(parsed.slug), intro: null, children: [] };
        orders.set(child, parsed);
        node.children.push(child);
      }
      node = child;
    });
    return node;
  };

  for (const [key, markdown] of Object.entries(files)) {
    const file = helpSourcePath(key);
    if (!file.endsWith('.md')) continue;
    const segments = file.split('/');
    const name = segments.pop()!.replace(/\.md$/, '');
    const category = categoryAt(segments);
    const parsed = parseSegment(name);
    const isIndex = parsed.slug === 'index';
    const path = isIndex ? category.path : routeOf([...segments, name]);
    const article: HelpArticle = {
      kind: 'article', path, file, markdown, text: plainText(markdown),
      title: firstHeading(markdown) ?? (isIndex ? category.name : humanize(parsed.slug)),
    };
    if (isIndex) {
      category.intro = article;
      if (category !== root) category.name = article.title;
    } else {
      orders.set(article, parsed);
      category.children.push(article);
    }
  }

  const sort = (c: HelpCategory) => {
    c.children.sort((a, b) => {
      const oa = orders.get(a)!, ob = orders.get(b)!;
      return oa.order - ob.order || oa.slug.localeCompare(ob.slug);
    });
    c.children.forEach(child => { if (child.kind === 'category') sort(child); });
  };
  sort(root);
  return root;
}

// The node at a route path ('' is the root), with the categories leading to it.
export function findHelpNode(root: HelpCategory, path: string): { node: HelpNode; trail: HelpCategory[] } | null {
  const target = path.replace(/^\/+|\/+$/g, '');
  const walk = (c: HelpCategory, trail: HelpCategory[]): { node: HelpNode; trail: HelpCategory[] } | null => {
    if (c.path === target) return { node: c, trail };
    for (const child of c.children) {
      if (child.kind === 'article' && child.path === target) return { node: child, trail: [...trail, c] };
      if (child.kind === 'category' && (target === child.path || target.startsWith(`${child.path}/`))) {
        const found = walk(child, [...trail, c]);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(root, []);
}

// Every article, in reading order (a category's introduction before its contents).
export function helpArticles(root: HelpCategory): HelpArticle[] {
  const out: HelpArticle[] = [];
  const walk = (c: HelpCategory) => {
    if (c.intro) out.push(c.intro);
    c.children.forEach(child => (child.kind === 'article' ? out.push(child) : walk(child)));
  };
  walk(root);
  return out;
}

// Resolves a relative path in an article ('../entries/01-create.md', 'images/a.png')
// against the article's folder. Null when it climbs out of docs/help.
export function resolveHelpPath(fromFile: string, href: string): string | null {
  const parts = fromFile.split('/').slice(0, -1);
  for (const part of href.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join('/');
}

// The route for a source path: an article file, a category folder, or its index.md.
export function routeForSource(root: HelpCategory, source: string): string | null {
  const clean = source.replace(/\/$/, '');
  for (const a of helpArticles(root)) if (a.file === clean) return a.path;
  const walk = (c: HelpCategory): string | null => {
    if (c.dir === clean || `${c.dir ? `${c.dir}/` : ''}index.md` === clean) return c.path;
    for (const child of c.children) if (child.kind === 'category') { const r = walk(child); if (r !== null) return r; }
    return null;
  };
  return walk(root);
}

// Articles matching every word of the query, title matches first.
export function searchHelp(root: HelpCategory, query: string): HelpArticle[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return helpArticles(root)
    .map(a => {
      const title = a.title.toLowerCase();
      const all = `${title} ${a.text.toLowerCase()}`;
      if (!words.every(w => all.includes(w))) return null;
      return { a, score: words.filter(w => title.includes(w)).length };
    })
    .filter((r): r is { a: HelpArticle; score: number } => r !== null)
    .sort((x, y) => y.score - x.score)
    .map(r => r.a);
}
