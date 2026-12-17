// The help center (/help). It's built into the client, so these steps run the client's own
// code (client/src/help): the tree the help page shows and the article renderer. The real
// articles are read from docs/help as the client bundles them (helpContent.ts does it with
// Vite's import.meta.glob, which only runs in Vite).
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import {
  buildHelpTree, findHelpNode, helpArticles, searchHelp,
  type HelpArticle, type HelpCategory, type HelpNode,
} from '../../client/src/help/helpTree';
import { renderHelpArticle } from '../../client/src/help/helpMarkdown';
import { helpLinkFrom, openedFrom, returnLink } from '../../client/src/help/returnLink';
import { assert } from '../support/expect';
import type { OpenCMSWorld } from '../support/world';

const HELP_DIR = path.resolve(__dirname, '../../docs/help');

interface HelpState {
  root: HelpCategory;
  images: Record<string, string>;   // source path under docs/help → URL
  page?: { article: HelpArticle; html: string; broken: string[] };
  found?: HelpArticle[];
}

function help(world: OpenCMSWorld): HelpState {
  const state = world.vars.get('help center') as HelpState | undefined;
  if (!state) throw new Error('No help articles in this scenario yet');
  return state;
}

// "/help/content-model/fields" → "content-model/fields"
const route = (address: string) => address.replace(/^\/help\/?/, '');

function nodeAt(world: OpenCMSWorld, address: string): { node: HelpNode; trail: HelpCategory[] } {
  const found = findHelpNode(help(world).root, route(address));
  if (!found) throw new Error(`There's no help page "${address}"`);
  return found;
}

// | file | text |   file: under docs/help; \n in the text is a new line.
Given('the help center has these articles:', function (this: OpenCMSWorld, table: DataTable) {
  const files = Object.fromEntries(table.hashes().map(row => [`docs/help/${row.file!.trim()}`, row.text!]));
  this.vars.set('help center', { root: buildHelpTree(files), images: {} } satisfies HelpState);
});

Given('the help center has the articles in docs\\/help', function (this: OpenCMSWorld) {
  const files: Record<string, string> = {};
  const images: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const source = path.relative(HELP_DIR, full).split(path.sep).join('/');
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.md')) files[`docs/help/${source}`] = readFileSync(full, 'utf8');
      else if (/\.(png|jpe?g|gif|webp|svg)$/i.test(entry.name)) images[source] = `/assets/${source}`;
    }
  };
  walk(HELP_DIR);
  this.vars.set('help center', { root: buildHelpTree(files), images } satisfies HelpState);
});

// Categories by name, articles as "- Title", nested by two spaces.
Then('the help center reads:', function (this: OpenCMSWorld, expected: string) {
  const lines: string[] = [];
  const walk = (c: HelpCategory, depth: number) => c.children.forEach(child => {
    const indent = '  '.repeat(depth);
    if (child.kind === 'article') lines.push(`${indent}- ${child.title}`);
    else {
      lines.push(`${indent}${child.name}`);
      walk(child, depth + 1);
    }
  });
  walk(help(this).root, 0);
  assert.equal(lines.join('\n'), expected.trim());
});

Then('the help home page is titled {string}', function (this: OpenCMSWorld, title: string) {
  assert.equal(help(this).root.intro?.title, title);
});

Then('the help home page has a title', function (this: OpenCMSWorld) {
  assert.ok(help(this).root.intro?.title, 'docs/help/index.md has no title');
});

Then('the help page {string} is the category {string}', function (this: OpenCMSWorld, address: string, name: string) {
  const { node } = nodeAt(this, address);
  assert.equal(node.kind, 'category', `"${address}" is an article`);
  assert.equal((node as HelpCategory).name, name);
});

Then('the help page {string} is the article {string}', function (this: OpenCMSWorld, address: string, title: string) {
  const { node } = nodeAt(this, address);
  assert.equal(node.kind, 'article', `"${address}" is a category`);
  assert.equal((node as HelpArticle).title, title);
});

// The breadcrumb: "Help › The content model › Fields".
Then('the help page {string} is found under {string}', function (this: OpenCMSWorld, address: string, trail: string) {
  assert.equal(nodeAt(this, address).trail.map(c => c.name).join(' › '), trail);
});

Then('there is no help page {string}', function (this: OpenCMSWorld, address: string) {
  assert.equal(findHelpNode(help(this).root, route(address)), null);
});

// An article, or a category's introduction.
When('someone opens the help page {string}', function (this: OpenCMSWorld, address: string) {
  const state = help(this);
  const { node } = nodeAt(this, address);
  const article = node.kind === 'article' ? node : node.intro;
  if (!article) throw new Error(`The category "${address}" has no introduction`);
  state.page = { article, ...renderHelpArticle(article, state.root, state.images) };
});

function page(world: OpenCMSWorld) {
  const shown = help(world).page;
  if (!shown) throw new Error('No help page has been opened yet');
  return shown;
}

Then('the help page links to {string}', function (this: OpenCMSWorld, href: string) {
  const { html } = page(this);
  assert.ok(html.includes(`href="${href}"`), `No link to ${href} in:\n${html}`);
});

Then('the help page opens {string} in a new tab', function (this: OpenCMSWorld, href: string) {
  const { html } = page(this);
  assert.ok(html.includes(`href="${href}" target="_blank" rel="noopener noreferrer"`), `No link to ${href} opening in a new tab in:\n${html}`);
});

Then('the help page has no broken links', function (this: OpenCMSWorld) {
  assert.deepEqual(page(this).broken, []);
});

Then('the help page reports {string} as a broken link', function (this: OpenCMSWorld, href: string) {
  assert.deepEqual(page(this).broken, [href]);
});

Then('the help page\'s heading {string} can be linked to as {string}', function (this: OpenCMSWorld, text: string, anchor: string) {
  const { html } = page(this);
  const id = anchor.replace(/^#/, '');
  assert.match(html, new RegExp(`<h[1-6] id="${id}">${text}</h[1-6]>`), html);
});

Then('the help page shows {string} as text', function (this: OpenCMSWorld, text: string) {
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const { html } = page(this);
  assert.ok(html.includes(escaped), `"${text}" isn't shown as text in:\n${html}`);
});

Then('the help page has no {string} element', function (this: OpenCMSWorld, tag: string) {
  assert.doesNotMatch(page(this).html, new RegExp(`<${tag}[\\s>]`, 'i'));
});

When('someone searches the help for {string}', function (this: OpenCMSWorld, query: string) {
  const state = help(this);
  state.found = searchHelp(state.root, query);
});

// A column of titles.
Then('the help search finds, in order:', function (this: OpenCMSWorld, table: DataTable) {
  assert.deepEqual(help(this).found?.map(a => a.title), table.raw().map(row => row[0]));
});

Then('the help search finds nothing', function (this: OpenCMSWorld) {
  assert.deepEqual(help(this).found, []);
});

Then('every help article starts with a {string} heading', function (this: OpenCMSWorld, marker: string) {
  const untitled = helpArticles(help(this).root).filter(a => !new RegExp(`^${marker}\\S`, 'm').test(a.markdown)).map(a => a.file);
  assert.deepEqual(untitled, []);
});

Then('no help article links to a page or picture that doesn\'t exist', function (this: OpenCMSWorld) {
  const { root, images } = help(this);
  const broken = helpArticles(root).flatMap(a => renderHelpArticle(a, root, images).broken.map(href => `${a.file}: ${href}`));
  assert.deepEqual(broken, []);
});

Then('no help category is empty', function (this: OpenCMSWorld) {
  const empty: string[] = [];
  const walk = (c: HelpCategory) => c.children.forEach(child => {
    if (child.kind !== 'category') return;
    if (child.children.length === 0) empty.push(child.dir);
    walk(child);
  });
  walk(help(this).root);
  assert.deepEqual(empty, []);
});

// A column of titles, in reading order.
Then('the help category {string} has the articles:', function (this: OpenCMSWorld, address: string, table: DataTable) {
  const { node } = nodeAt(this, address);
  assert.equal(node.kind, 'category', `"${address}" is an article`);
  const titles = (node as HelpCategory).children.map(c => (c.kind === 'article' ? c.title : c.name));
  assert.deepEqual(titles, table.raw().map(row => row[0]));
});

// ── Returning to the app (returnLink.ts) ──────────────────────────────────────────────
// The (?) icon opens help in a new tab, with the page it's on in the address (helpLinkFrom).
// The help site reads it back as it loads (openedFrom), remembering it in the tab's
// sessionStorage (here a Map), and its top-right button leads there (returnLink).

interface HelpTab { signedIn: boolean; memory: Map<string, string>; from?: string | null }

function helpTab(world: OpenCMSWorld): HelpTab {
  const tab = world.vars.get('help tab') as HelpTab | undefined;
  if (!tab) throw new Error('No one has been set up to open help in this scenario');
  return tab;
}

function loadHelp(tab: HelpTab, address: string) {
  const { pathname, search } = new URL(address, 'https://opencms.test');
  assert.ok(pathname === '/help' || pathname.startsWith('/help/'), `${address} isn't a help page`);
  tab.from = openedFrom(search, { getItem: key => tab.memory.get(key) ?? null, setItem: (key, value) => { tab.memory.set(key, value); } });
}

Given('someone is signed in', function (this: OpenCMSWorld) {
  this.vars.set('help tab', { signedIn: true, memory: new Map() } satisfies HelpTab);
});

Given('someone isn\'t signed in', function (this: OpenCMSWorld) {
  this.vars.set('help tab', { signedIn: false, memory: new Map() } satisfies HelpTab);
});

When('they open help from {string}', function (this: OpenCMSWorld, page: string) {
  const tab = helpTab(this);
  tab.memory = new Map();
  loadHelp(tab, helpLinkFrom(page));
});

// In a tab of its own, as the sign-in page's link and a typed address do.
When('they open the help site directly', function (this: OpenCMSWorld) {
  const tab = helpTab(this);
  tab.memory = new Map();
  loadHelp(tab, '/help');
});

// Links between articles drop the page help came from from the address.
When('they go to another article and reload the page', function (this: OpenCMSWorld) {
  loadHelp(helpTab(this), '/help/getting-started/signing-in');
});

Then('the help site\'s button reads {string} and leads to {string}', function (this: OpenCMSWorld, label: string, to: string) {
  const tab = helpTab(this);
  if (tab.from === undefined) throw new Error('Help hasn\'t been opened in this scenario');
  assert.deepEqual(returnLink(tab.from, tab.signedIn), { label, to });
});
