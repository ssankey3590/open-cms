import { describe, expect, it } from 'vitest';
import { validateSchema, type BlocksField, type FieldDef } from './fields';
import { moveValues } from './fieldMoves';
import {
  blockSources, composeMoves, reusableBlockIssues, reusableBlockMoves, reusableBlockType, reusableBlockUpgrades, reusableBlockUses, upgradeReusableBlock,
  validateReusableBlock, withReusableBlocks, withoutBlockSources, type ReusableBlockVersions,
} from './reusableBlocks';

const text = (uid: string, displayName = uid): FieldDef => ({ uid, displayName, type: 'text' });
const v1: FieldDef[] = [
  { uid: 'image', displayName: 'Image', type: 'asset', options: { kind: 'image' } },
  text('caption', 'Caption'),
  { uid: 'diagram', displayName: 'Diagram', type: 'diagram' },
];
const v2: FieldDef[] = [...v1, text('credit', 'Credit')];
const versions: ReusableBlockVersions = {
  'media_panel@1': { fields: v1 },
  'media_panel@2': { fields: v2, titleField: 'caption' },
};

// A content type with the reusable block in a blocks field (empty fields: the server fills them).
const article = (version = 1, fields: FieldDef[] = []): FieldDef[] => [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  {
    uid: 'body', displayName: 'Body', type: 'blocks', blocks: [
      { uid: 'quote', displayName: 'Quote', type: 'group', fields: [text('text', 'Text')] },
      { uid: 'media', displayName: 'Media', type: 'group', fields, source: { uid: 'media_panel', version } },
    ],
  },
];
const blockAt = (schema: FieldDef[], i = 1) => (schema[1] as BlocksField).blocks[i]!;

describe('reusable block definitions', () => {
  it('accepts the fields a block type can hold', () => {
    expect(validateReusableBlock(v1, undefined)).toEqual({ fields: v1, issues: [] });
    expect(validateReusableBlock(v2, 'caption').issues).toEqual([]);
  });

  it('refuses blocks, global fields, translatable and unique fields', () => {
    const issues = validateReusableBlock([
      { uid: 'inner', displayName: 'Inner', type: 'blocks', blocks: [] },
      { uid: 'addr', displayName: 'Address', type: 'global_field', globalFieldUid: 'address' },
      { uid: 'name', displayName: 'Name', type: 'text', localized: true },
      { uid: 'code', displayName: 'Code', type: 'text', unique: true },
    ], undefined).issues;
    expect(issues.map(i => [i.path, i.message])).toEqual([
      [[0, 'type'], 'A block can’t contain another blocks field'],
      [[1, 'globalFieldUid'], 'A reusable block can’t contain a global field'],
      [[2, 'localized'], 'Only top-level fields can be translatable; make the group translatable instead'],
      [[3, 'unique'], 'Only top-level fields of a content type can be unique'],
    ]);
  });

  it('checks references and the title field', () => {
    const link: FieldDef = { uid: 'author', displayName: 'Author', type: 'reference', refTo: ['person'] };
    expect(validateReusableBlock([link], undefined, { contentTypes: ['person'] }).issues).toEqual([]);
    expect(validateReusableBlock([link], undefined, { contentTypes: [] }).issues[0]!.message).toBe('There\'s no content type "person"');
    expect(validateReusableBlock(v1, 'image').issues).toEqual([{ path: ['titleField'], message: 'The title field must be single line text with one value' }]);
  });
});

describe('reusable blocks in a content type', () => {
  it('finds the versions a schema asks for, in unchecked input too', () => {
    expect(blockSources(article(2))).toEqual([{ uid: 'media_panel', version: 2 }]);
    expect(blockSources([{ type: 'blocks', blocks: [{ source: { uid: 'x', version: 'one' } }, null] }, 'junk'])).toEqual([]);
    expect(blockSources(null)).toEqual([]);
  });

  it('fills a reusable block with its version’s fields, whatever the save sent', () => {
    const filled = withReusableBlocks(article(1, [text('other')]), versions);
    expect(blockAt(filled).fields).toEqual(v1);
    expect(blockAt(filled).titleField).toBeUndefined();
    const two = withReusableBlocks(article(2), versions);
    expect(blockAt(two)).toEqual({ uid: 'media', displayName: 'Media', type: 'group', fields: v2, titleField: 'caption', source: { uid: 'media_panel', version: 2 } });
    expect(validateSchema(two).issues).toEqual([]);
    // Other block types are left alone.
    expect(blockAt(two, 0)).toEqual(blockAt(article(), 0));
  });

  it('fills reusable blocks in a blocks field inside a group', () => {
    const nested: FieldDef[] = [{ uid: 'extra', displayName: 'Extra', type: 'group', fields: [article(1)[1]!] }];
    const filled = withReusableBlocks(nested, versions) as FieldDef[];
    const blocks = (filled[0] as { fields: BlocksField[] }).fields[0]!.blocks;
    expect(blocks[1]!.fields).toEqual(v1);
  });

  it('reports a version that doesn’t exist', () => {
    expect(reusableBlockIssues(withReusableBlocks(article(9), versions), versions)).toEqual([
      { path: [1, 'blocks', 1, 'source'], message: 'There’s no version 9 of the reusable block "media_panel"' },
    ]);
    expect(reusableBlockIssues(withReusableBlocks(article(1), versions), versions)).toEqual([]);
  });

  it('lists where a schema uses reusable blocks', () => {
    expect(reusableBlockUses(article(1, v1))).toEqual([{ uid: 'media_panel', version: 1, chain: ['body', 'media'], label: 'Body › Media' }]);
    expect(reusableBlockUses([text('title')])).toEqual([]);
  });

  it('moves every use of a block to a new version', () => {
    const upgraded = upgradeReusableBlock(article(1, v1), 'media_panel', 2, versions['media_panel@2']!);
    expect(blockAt(upgraded)).toMatchObject({ uid: 'media', displayName: 'Media', fields: v2, titleField: 'caption', source: { uid: 'media_panel', version: 2 } });
    expect(upgradeReusableBlock(article(1, v1), 'other', 2, versions['media_panel@2']!)).toEqual(article(1, v1));
  });

  it('tells which uses a save moves to another version', () => {
    expect(reusableBlockUpgrades(article(1, v1), article(2, v2))).toEqual([{ uid: 'media_panel', chain: ['body', 'media'], from: 1, to: 2 }]);
    expect(reusableBlockUpgrades(article(1, v1), article(1, v1))).toEqual([]);
    expect(reusableBlockUpgrades([text('title')], article(2, v2))).toEqual([]);
  });

  it('makes a block type for the builder, with a uid of its own', () => {
    const def = { uid: 'media_panel', title: 'Media panel', description: 'An image with notes' };
    expect(reusableBlockType(def, 2, versions['media_panel@2']!, [])).toEqual({
      uid: 'media_panel', displayName: 'Media panel', helpText: 'An image with notes', type: 'group', fields: v2, titleField: 'caption', source: { uid: 'media_panel', version: 2 },
    });
    expect(reusableBlockType(def, 1, versions['media_panel@1']!, ['media_panel']).uid).toBe('media_panel_2');
  });

  it('leaves ordinary block types behind when copied to another project', () => {
    const plain = withoutBlockSources(article(1, v1));
    expect(blockAt(plain)).toEqual({ uid: 'media', displayName: 'Media', type: 'group', fields: v1 });
    expect(validateSchema(plain).issues).toEqual([]);
  });
});

describe('composing moves of several versions', () => {
  it('follows a field moved twice', () => {
    expect(composeMoves([{ from: ['a'], to: ['b'] }], [{ from: ['b'], to: ['c'] }])).toEqual([{ from: ['a'], to: ['c'] }]);
  });

  it('follows a field inside a group that moves later', () => {
    expect(composeMoves([{ from: ['caption'], to: ['details', 'caption'] }], [{ from: ['details'], to: ['info'] }])).toEqual([
      { from: ['caption'], to: ['info', 'caption'] },
      { from: ['details'], to: ['info'] },
    ]);
  });

  it('moves a field of a group that moved earlier from where it was first', () => {
    expect(composeMoves([{ from: ['group'], to: ['box'] }], [{ from: ['box', 'x'], to: ['y'] }])).toEqual([
      { from: ['group'], to: ['box'] },
      { from: ['group', 'x'], to: ['y'] },
    ]);
  });

  it('drops a field moved back where it was', () => {
    expect(composeMoves([{ from: ['a'], to: ['b'] }], [{ from: ['b'], to: ['a'] }])).toEqual([]);
  });

  it('makes each version’s moves at every use that moves to a later version', () => {
    const movesOf = (_uid: string, v: number) => (v === 2 ? [{ from: ['caption'], to: ['details', 'caption'] }] : v === 3 ? [{ from: ['details'], to: ['info'] }] : []);
    // The group "details" came with version 2, so only the caption has values to move.
    expect(reusableBlockMoves([{ uid: 'media_panel', chain: ['body', 'media'], from: 1, to: 3 }], movesOf, article(1, v1))).toEqual([
      { from: ['body', 'media', 'caption'], to: ['body', 'media', 'info', 'caption'] },
    ]);
    expect(reusableBlockMoves([{ uid: 'media_panel', chain: ['body', 'media'], from: 3, to: 1 }], movesOf, article(3, v1))).toEqual([]);
  });

  it('moves values as the versions did, one after the other', () => {
    const s1: FieldDef[] = [text('caption'), text('credit')];
    const s3: FieldDef[] = [{ uid: 'info', displayName: 'Info', type: 'group', fields: [text('caption')] }, text('credit')];
    const moves = composeMoves([{ from: ['caption'], to: ['details', 'caption'] }], [{ from: ['details'], to: ['info'] }]);
    expect(moveValues({ caption: 'A cat', credit: 'Ann' }, moves, s1, s3)).toEqual({ info: { caption: 'A cat' }, credit: 'Ann' });
  });
});
