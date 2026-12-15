import { describe, expect, it } from 'vitest';
import type { TemplateBlock } from '@opencms/shared';
import { appendBlock, blockOnlyLabel, blockSummary, getBlock, issueBlock, moveBlock, placeBlock, removeBlock, siblingBlocks, updateBlock } from './blockTree';

const text = (t: string): TemplateBlock => ({ type: 'text', text: t });
const tree: TemplateBlock[] = [
  text('a'),
  { type: 'repeat', path: 'events', alias: 'event', children: [text('b'), { type: 'if', path: 'event.x', children: [text('c')] }] },
];

describe('blockTree', () => {
  it('reads nested blocks', () => {
    expect(getBlock(tree, [1, 1, 0])).toEqual(text('c'));
    expect(getBlock(tree, [0, 0])).toBeUndefined();   // a text block has no children
  });

  it('updates, removes and appends without touching the original', () => {
    const updated = updateBlock(tree, [1, 0], () => text('B'));
    expect(getBlock(updated, [1, 0])).toEqual(text('B'));
    expect(getBlock(tree, [1, 0])).toEqual(text('b'));

    expect(getBlock(removeBlock(tree, [1, 0]), [1, 0])?.type).toBe('if');

    const added = appendBlock(tree, [1, 1], text('d'));
    expect(added.path).toEqual([1, 1, 1]);
    expect(getBlock(added.blocks, added.path)).toEqual(text('d'));
  });

  it('moves among siblings, and not past the ends', () => {
    const down = moveBlock(tree, [1, 0], 1);
    expect(down.path).toEqual([1, 1]);
    expect(getBlock(down.blocks, [1, 1])).toEqual(text('b'));
    expect(moveBlock(tree, [0], -1)).toEqual({ blocks: tree, path: [0] });
  });

  it('places a block after a sibling, at any level', () => {
    const nested = placeBlock(tree, [1, 0], 1);
    expect(nested.path).toEqual([1, 1]);
    expect(siblingBlocks(nested.blocks, nested.path).map(b => b.type)).toEqual(['if', 'text']);
    const top = placeBlock(tree, [1], -1);
    expect(top.path).toEqual([0]);
    expect(top.blocks.map(blockSummary)).toEqual(['Repeat · each events as event', 'Text · a']);
    expect(placeBlock(tree, [1, 1], 0)).toEqual({ blocks: tree, path: [1, 1] });   // already there
  });

  it('lists the siblings of a block', () => {
    expect(siblingBlocks(tree, [0])).toBe(tree);
    expect(siblingBlocks(tree, [1, 1, 0])).toEqual([text('c')]);
    expect(siblingBlocks(tree, [0, 0])).toEqual([]);
  });

  it('maps validation issue paths to blocks', () => {
    expect(issueBlock([1, 'children', 1, 'children', 0])).toEqual([1, 1, 0]);
    expect(issueBlock([1, 'columns', 0, 'text'])).toEqual([1]);
    expect(issueBlock([])).toEqual([]);
  });

  it('tags blocks made for one kind of file with that format', () => {
    expect(blockOnlyLabel(text('a'))).toBeNull();
    expect(blockOnlyLabel({ ...text('a'), only: 'pdf' })).toBe('PDF only');
    expect(blockOnlyLabel({ ...text('a'), only: 'docx' })).toBe('Word only');
    expect(blockOnlyLabel({ ...text('a'), only: 'md' })).toBe('Markdown only');
  });
});
