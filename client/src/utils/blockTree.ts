// Pure helpers for editing a template's block tree. A BlockPath is the index at each
// level: [2, 0] is the first child of the third top-level block.
import { OUTPUT_FORMAT_LABELS, TEXT_STYLE_LABELS, hasChildren, type TemplateBlock } from '@opencms/shared';
import { placeAfter } from './reorder';

export type BlockPath = number[];

export const blockKey = (path: BlockPath) => path.join('.');

export function getBlock(blocks: TemplateBlock[], path: BlockPath): TemplateBlock | undefined {
  let list = blocks;
  let block: TemplateBlock | undefined;
  for (const i of path) {
    block = list[i];
    if (!block) return undefined;
    list = hasChildren(block) ? block.children : [];
  }
  return block;
}

// Applies `fn` to the list at `parent` (the top level for []).
function updateList(blocks: TemplateBlock[], parent: BlockPath, fn: (list: TemplateBlock[]) => TemplateBlock[]): TemplateBlock[] {
  if (parent.length === 0) return fn(blocks);
  const [i, ...rest] = parent;
  return blocks.map((b, j) => (j === i && hasChildren(b) ? { ...b, children: updateList(b.children, rest, fn) } : b));
}

export function updateBlock(blocks: TemplateBlock[], path: BlockPath, fn: (b: TemplateBlock) => TemplateBlock): TemplateBlock[] {
  const i = path[path.length - 1]!;
  return updateList(blocks, path.slice(0, -1), list => list.map((b, j) => (j === i ? fn(b) : b)));
}

export function removeBlock(blocks: TemplateBlock[], path: BlockPath): TemplateBlock[] {
  const i = path[path.length - 1]!;
  return updateList(blocks, path.slice(0, -1), list => list.filter((_, j) => j !== i));
}

// Moves a block up or down among its siblings; returns its new path.
export function moveBlock(blocks: TemplateBlock[], path: BlockPath, delta: -1 | 1): { blocks: TemplateBlock[]; path: BlockPath } {
  const i = path[path.length - 1]!;
  const parent = path.slice(0, -1);
  let moved = false;
  const next = updateList(blocks, parent, list => {
    if (i + delta < 0 || i + delta >= list.length) return list;
    moved = true;
    const copy = [...list];
    [copy[i], copy[i + delta]] = [copy[i + delta]!, copy[i]!];
    return copy;
  });
  return { blocks: next, path: moved ? [...parent, i + delta] : path };
}

// Moves a block to just after the sibling at index `after` (-1: first); returns its new path.
export function placeBlock(blocks: TemplateBlock[], path: BlockPath, after: number): { blocks: TemplateBlock[]; path: BlockPath } {
  const i = path[path.length - 1]!;
  const parent = path.slice(0, -1);
  let index = i;
  const next = updateList(blocks, parent, list => { const placed = placeAfter(list, i, after); index = placed.index; return placed.list; });
  return index === i ? { blocks, path } : { blocks: next, path: [...parent, index] };
}

// The blocks at the same level as path (its parent's children, or the top level).
export function siblingBlocks(blocks: TemplateBlock[], path: BlockPath): TemplateBlock[] {
  if (path.length <= 1) return blocks;
  const parent = getBlock(blocks, path.slice(0, -1));
  return parent && hasChildren(parent) ? parent.children : [];
}

// Adds a block at the end of `parent`'s children (or of the top level); returns its path.
export function appendBlock(blocks: TemplateBlock[], parent: BlockPath, block: TemplateBlock): { blocks: TemplateBlock[]; path: BlockPath } {
  let index = 0;
  const next = updateList(blocks, parent, list => { index = list.length; return [...list, block]; });
  return { blocks: next, path: [...parent, index] };
}

// An issue path from validateTemplate ([3, 'children', 0, …]) → the block it is about.
export function issueBlock(path: (string | number)[]): BlockPath {
  const out: BlockPath = [];
  for (let i = 0; i < path.length; i++) {
    if (typeof path[i] !== 'number') break;
    out.push(path[i] as number);
    if (path[i + 1] !== 'children') break;
    i++;
  }
  return out;
}

export function newBlock(type: TemplateBlock['type']): TemplateBlock {
  switch (type) {
    case 'heading': return { type, level: 2, text: 'Heading' };
    case 'text': return { type, text: '' };
    case 'richText': return { type, path: '', emptyText: '—' };
    case 'image': return { type, path: '' };
    case 'list': return { type, path: '', emptyText: '—' };
    case 'table': return { type, columns: [{ header: 'Column', text: '' }], rows: [['']] };
    case 'tableField': return { type, path: '', emptyText: '—' };
    case 'repeat': return { type, path: '', alias: 'item', children: [] };
    case 'if': return { type, path: '', children: [] };
    case 'cover': return { type, children: [{ type: 'text', style: 'title', text: 'Title' }] };
    case 'diagram': return { type, kind: 'context', path: '', from: 'from', to: 'to', label: 'System' };
    case 'toc': return { type };
    case 'pageBreak': return { type };
  }
}

// The tag of a block made for one kind of file ("Markdown only"), or null.
export const blockOnlyLabel = (b: TemplateBlock): string | null => (b.only ? `${OUTPUT_FORMAT_LABELS[b.only]} only` : null);

const short = (s: string) => (s.length > 60 ? `${s.slice(0, 59)}…` : s);

// One line describing a block, as the tree shows it.
export function blockSummary(b: TemplateBlock): string {
  switch (b.type) {
    case 'heading': return `H${b.level}${b.numbered ? ' #' : ''} · ${short(b.text) || '(empty)'}`;
    case 'text': return `${b.style && b.style !== 'body' ? TEXT_STYLE_LABELS[b.style] : 'Text'} · ${short(b.text) || '(empty)'}`;
    case 'richText': return `Rich text · ${b.path || '(no field)'}`;
    case 'image': return `Image · ${b.path || '(no field)'}${b.width && b.width !== 100 ? ` · ${b.width}%` : ''}`;
    case 'list': return `List · ${b.path || '(no field)'}`;
    case 'table': return b.path ? `Table · a row per ${b.path}` : `Table · ${b.rows?.length ?? 0} fixed rows`;
    case 'tableField': return `Table field · ${b.path || '(no field)'}`;
    case 'repeat': return `Repeat · each ${b.path || '(no field)'} as ${b.alias}`;
    case 'if': return `If ${b.path || '(no field)'} is ${b.not ? 'empty' : 'filled in'}`;
    case 'cover': return 'Cover page';
    case 'diagram': return `Context diagram · ${b.path || '(no field)'}`;
    case 'toc': return 'Table of contents';
    case 'pageBreak': return 'Page break';
  }
}
