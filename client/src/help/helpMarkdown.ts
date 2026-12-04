// Help articles to HTML. Raw HTML in an article is shown as text (html: false), and
// markdown-it refuses javascript: and similar links, so an article can't inject markup.
// Relative links to other articles ('../entries/01-create.md', a folder, or its
// index.md) become /help/… routes; relative images become their bundled URLs.
import MarkdownIt, { type Options, type Renderer, type Token } from 'markdown-it';
import { resolveHelpPath, routeForSource, type HelpArticle, type HelpCategory } from './helpTree';

interface Env {
  article: HelpArticle;
  root: HelpCategory;
  images: Record<string, string>;   // source path under docs/help → URL
  broken: string[];                  // links and images that point at nothing
  ids: Set<string>;
}

const md = new MarkdownIt({ html: false, linkify: true });
const isExternal = (href: string) => /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//');

const renderDefault = (tokens: Token[], idx: number, options: Options, _env: unknown, self: Renderer) =>
  self.renderToken(tokens, idx, options);

md.renderer.rules.link_open = (tokens, idx, options, env: Env, self) => {
  const token = tokens[idx]!;
  const href = token.attrGet('href') ?? '';
  if (isExternal(href)) {
    token.attrSet('target', '_blank');
    token.attrSet('rel', 'noopener noreferrer');
  } else if (href && !href.startsWith('#') && !href.startsWith('/')) {
    const [path = '', hash] = href.split('#');
    const source = resolveHelpPath(env.article.file, decodeURIComponent(path));
    const route = source === null ? null : routeForSource(env.root, source);
    if (route === null) env.broken.push(href);
    else token.attrSet('href', `/help${route ? `/${route}` : ''}${hash ? `#${hash}` : ''}`);
  }
  return renderDefault(tokens, idx, options, env, self);
};

md.renderer.rules.image = (tokens, idx, options, env: Env, self) => {
  const token = tokens[idx]!;
  const src = token.attrGet('src') ?? '';
  if (src && !isExternal(src)) {
    const source = resolveHelpPath(env.article.file, decodeURIComponent(src));
    const url = source === null ? undefined : env.images[source];
    if (url) token.attrSet('src', url);
    else env.broken.push(src);
  }
  token.attrSet('loading', 'lazy');
  return self.renderToken(tokens, idx, options);
};

// Headings get ids, so a link can point at a section (#creating-an-entry).
md.renderer.rules.heading_open = (tokens, idx, options, env: Env, self) => {
  const text = tokens[idx + 1]?.content ?? '';
  const base = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section';
  let id = base;
  for (let i = 2; env.ids.has(id); i++) id = `${base}-${i}`;
  env.ids.add(id);
  tokens[idx]!.attrSet('id', id);
  return renderDefault(tokens, idx, options, env, self);
};

// The article as HTML, and anything it links to that doesn't exist.
export function renderHelpArticle(article: HelpArticle, root: HelpCategory, images: Record<string, string> = {}): { html: string; broken: string[] } {
  const env: Env = { article, root, images, broken: [], ids: new Set() };
  return { html: md.render(article.markdown, env), broken: env.broken };
}
