import { describe, expect, it } from 'vitest';
import type { BlockDef, BlocksField, FieldDef } from './fields';
import { validateSchema } from './fields';
import {
  BLOCK_GROUP_FIELD, blockGroupIssues, blockGroupRefs, blockGroupUpgrades, blockGroupUses, blockGroupVersionKey, detachBlockGroup, upgradeBlockGroup,
  linkBlockGroup, validateBlockGroup, withBlockGroups, withoutForeignGroups, type BlockGroupVersions,
} from './blockGroups';
import { withoutBlockSources } from './reusableBlocks';

const text = (uid: string, displayName = uid): FieldDef => ({ uid, displayName, type: 'text' });
const block = (uid: string, displayName: string, fields: FieldDef[]): BlockDef => ({ uid, displayName, type: 'group', fields });
const textBlock = block('text', 'Text', [{ uid: 'body', displayName: 'Body', type: 'rich_text' }]);
const imageBlock = block('image', 'Image', [{ uid: 'image', displayName: 'Image', type: 'asset', options: { kind: 'image' } }]);
const tableBlock = block('table', 'Table', [{ uid: 'table', displayName: 'Table', type: 'table' }]);
const diagramBlock = block('diagram', 'Diagram', [{ uid: 'diagram', displayName: 'Diagram', type: 'diagram' }]);

const versions: BlockGroupVersions = {
  'content_blocks@1': { blocks: [textBlock, imageBlock, tableBlock] },
  'content_blocks@2': { blocks: [textBlock, imageBlock, tableBlock, diagramBlock] },
  'article_only@1': { blocks: [textBlock], contentType: 'article' },
};

// A content type with two steps' blocks fields linked to the group, one with a local option.
const report = (version = 1, introBlocks: BlockDef[] = [], detailBlocks: BlockDef[] = []): FieldDef[] => [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'intro', displayName: 'Introduction', type: 'blocks', group: { uid: 'content_blocks', version }, blocks: introBlocks },
  {
    uid: 'details', displayName: 'Details', type: 'group', fields: [
      { uid: 'sections', displayName: 'Sections', type: 'blocks', group: { uid: 'content_blocks', version }, blocks: [...detailBlocks, block('quote', 'Quote', [text('quote', 'Quote')])] },
    ],
  },
];
const blocksAt = (schema: FieldDef[], path: 'intro' | 'sections') =>
  path === 'intro' ? (schema[1] as BlocksField).blocks : ((schema[2] as { fields: FieldDef[] }).fields[0] as BlocksField).blocks;

describe('block group definitions', () => {
  it('accepts the block options a modular blocks field can offer', () => {
    expect(validateBlockGroup([textBlock, imageBlock])).toEqual({ blocks: [textBlock, imageBlock], issues: [] });
  });

  it('refuses an empty group, duplicate options and invalid fields, with paths from the group’s options', () => {
    expect(validateBlockGroup([]).issues).toEqual([{ path: [], message: 'Add at least one block type' }]);
    expect(validateBlockGroup([textBlock, textBlock]).issues).toEqual([{ path: [1, 'uid'], message: 'Another block type here already uses "text"' }]);
    expect(validateBlockGroup([block('nested', 'Nested', [{ uid: 'more', displayName: 'More', type: 'blocks', blocks: [textBlock] }])]).issues)
      .toEqual([{ path: [0, 'fields', 0, 'type'], message: 'A block can’t contain another blocks field' }]);
  });

  it('drops the “from a group” marks its options were sent with', () => {
    expect(validateBlockGroup([{ ...textBlock, fromGroup: true }]).blocks).toEqual([textBlock]);
  });

  it('is edited in the builder as one modular blocks field', () => {
    expect(BLOCK_GROUP_FIELD).toBe('blocks');
  });
});

describe('modular blocks fields that use a block group', () => {
  it('lists the versions a schema asks for, once each', () => {
    expect(blockGroupRefs(report(1))).toEqual([{ uid: 'content_blocks', version: 1 }]);
    expect(blockGroupRefs('not a schema')).toEqual([]);
    expect(blockGroupVersionKey({ uid: 'content_blocks', version: 2 })).toBe('content_blocks@2');
  });

  it('get the group version’s options, marked, ahead of their own', () => {
    const schema = withBlockGroups(report(1), versions);
    expect(blocksAt(schema, 'intro')).toEqual([textBlock, imageBlock, tableBlock].map(b => ({ ...b, fromGroup: true })));
    expect(blocksAt(schema, 'sections').map(b => [b.uid, !!b.fromGroup])).toEqual([['text', true], ['image', true], ['table', true], ['quote', false]]);
    expect(validateSchema(schema).issues).toEqual([]);
  });

  it('replace whatever group options the save sent with the version’s', () => {
    const tampered = report(1, [{ ...textBlock, displayName: 'Changed', fromGroup: true }]);
    expect(blocksAt(withBlockGroups(tampered, versions), 'intro')[0]!.displayName).toBe('Text');
  });

  it('keep the options as their own once the group is detached', () => {
    const linked = withBlockGroups(report(1), versions);
    const intro = detachBlockGroup(linked[1] as BlocksField);
    expect(intro.group).toBeUndefined();
    expect(intro.blocks.map(b => [b.uid, b.fromGroup])).toEqual([['text', undefined], ['image', undefined], ['table', undefined]]);
    // The server does the same with marks left on a field without a group.
    const unlinked = withBlockGroups([{ ...(linked[1] as BlocksField), group: undefined } as unknown as FieldDef], versions);
    expect((unlinked[0] as BlocksField).blocks.every(b => b.fromGroup === undefined)).toBe(true);
  });

  it('report unknown versions, groups of another content type, and the team’s sections', () => {
    const schema = withBlockGroups(report(3), versions);
    expect(blockGroupIssues(schema, versions, 'report')).toEqual([
      { path: [1, 'group'], message: 'There’s no version 3 of the block group "content_blocks"' },
      { path: [2, 'fields', 0, 'group'], message: 'There’s no version 3 of the block group "content_blocks"' },
    ]);
    const other: FieldDef[] = [{ uid: 'body', displayName: 'Body', type: 'blocks', group: { uid: 'article_only', version: 1 }, blocks: [] }];
    expect(blockGroupIssues(withBlockGroups(other, versions), versions, 'report'))
      .toEqual([{ path: [0, 'group'], message: 'The block group "article_only" belongs to another content type' }]);
    expect(blockGroupIssues(withBlockGroups(other, versions), versions, 'article')).toEqual([]);
    const library: FieldDef[] = [{ uid: 'pages', displayName: 'Pages', type: 'blocks', library: true, group: { uid: 'content_blocks', version: 1 }, blocks: [] }];
    expect(blockGroupIssues(library, versions, 'report')).toEqual([{ path: [0, 'group'], message: 'A field that uses the team’s sections can’t use a block group' }]);
  });

  it('list where they are, at which version, with their own options', () => {
    expect(blockGroupUses(withBlockGroups(report(1), versions))).toEqual([
      { uid: 'content_blocks', version: 1, chain: ['intro'], label: 'Introduction', localBlocks: [] },
      { uid: 'content_blocks', version: 1, chain: ['details', 'sections'], label: 'Details › Sections', localBlocks: ['Quote'] },
    ]);
  });

  it('move to a later version, all of them or the ones chosen, keeping their own options', () => {
    const v2 = versions['content_blocks@2']!;
    const all = upgradeBlockGroup(withBlockGroups(report(1), versions), 'content_blocks', 2, v2);
    expect(blocksAt(all, 'intro').map(b => b.uid)).toEqual(['text', 'image', 'table', 'diagram']);
    expect(blocksAt(all, 'sections').map(b => b.uid)).toEqual(['text', 'image', 'table', 'diagram', 'quote']);

    const one = upgradeBlockGroup(withBlockGroups(report(1), versions), 'content_blocks', 2, v2, [['details', 'sections']]);
    expect((one[1] as BlocksField).group).toEqual({ uid: 'content_blocks', version: 1 });
    expect(blocksAt(one, 'intro').map(b => b.uid)).toEqual(['text', 'image', 'table']);
    expect(blocksAt(one, 'sections').map(b => b.uid)).toEqual(['text', 'image', 'table', 'diagram', 'quote']);
    expect(blockGroupUpgrades(report(1), one)).toEqual([{ uid: 'content_blocks', chain: ['details', 'sections'], from: 1, to: 2 }]);
  });

  it('are linked in the builder with the group’s options first, keeping their own that aren’t the group’s', () => {
    const field: BlocksField = { uid: 'body', displayName: 'Body', type: 'blocks', blocks: [textBlock, block('quote', 'Quote', [text('quote')])] };
    const linked = linkBlockGroup(field, { uid: 'content_blocks', version: 1, blocks: versions['content_blocks@1']!.blocks });
    expect(linked.group).toEqual({ uid: 'content_blocks', version: 1 });
    expect(linked.blocks.map(b => [b.uid, !!b.fromGroup])).toEqual([['text', true], ['image', true], ['table', true], ['quote', false]]);
  });

  it('keep a group another content type owns as options of their own in a copy', () => {
    const other: FieldDef[] = [{ uid: 'body', displayName: 'Body', type: 'blocks', group: { uid: 'article_only', version: 1 }, blocks: [] }];
    const copy = withoutForeignGroups(withBlockGroups(other, versions), versions, 'report');
    expect(copy[0]).toEqual({ uid: 'body', displayName: 'Body', type: 'blocks', blocks: [textBlock] });
    expect(withoutForeignGroups(withBlockGroups(report(1), versions), versions, 'report')).toEqual(withBlockGroups(report(1), versions));
  });

  it('become ordinary fields in a copy for another project', () => {
    const copy = withoutBlockSources(withBlockGroups(report(1), versions));
    expect((copy[1] as BlocksField).group).toBeUndefined();
    expect(blocksAt(copy, 'sections').every(b => b.fromGroup === undefined)).toBe(true);
  });
});
