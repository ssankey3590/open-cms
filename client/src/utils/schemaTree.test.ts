import { describe, expect, it } from 'vitest';
import type { BlocksField, FieldDef } from '@opencms/shared';
import {
  allUidChains, appendField, canMoveTo, dropMovesUnder, inBlockGroup, inOuterList, inReusableBlock, isGroupOption, originOf, pasteField, pasteProblem, placeChoices, recordMove, renameInMoves, followsDisplayName, getField, issueTarget, moveField, moveFieldTo, placeField, removeField, uidChain, uidFromName, uniqueUid, updateField,
} from './schemaTree';

const text = (uid: string): FieldDef => ({ uid, displayName: uid, type: 'text' });
const schema: FieldDef[] = [
  text('title'),
  { uid: 'contact', displayName: 'Contact', type: 'group', fields: [text('name'), text('email')] },
];

describe('schemaTree', () => {
  it('reads nested fields by path', () => {
    expect(getField(schema, [1, 1])?.uid).toBe('email');
    expect(getField(schema, [0, 0])).toBeUndefined();
    expect(getField(schema, [5])).toBeUndefined();
  });

  it('updates, removes and appends without mutating', () => {
    const updated = updateField(schema, [1, 0], f => ({ ...f, displayName: 'Full name' }));
    expect(getField(updated, [1, 0])?.displayName).toBe('Full name');
    expect(getField(schema, [1, 0])?.displayName).toBe('name');

    expect((getField(removeField(schema, [1, 0]), [1]) as { fields: FieldDef[] }).fields.map(f => f.uid)).toEqual(['email']);

    const appended = appendField(schema, [1], text('phone'));
    expect(appended.path).toEqual([1, 2]);
    expect(getField(appended.schema, [1, 2])?.uid).toBe('phone');
    expect(appendField(schema, [], text('x')).path).toEqual([2]);
  });

  it('moves fields within their level and reports the new path', () => {
    const moved = moveField(schema, [1, 1], -1);
    expect(moved.path).toEqual([1, 0]);
    expect(getField(moved.schema, [1, 0])?.uid).toBe('email');
    expect(moveField(schema, [0], -1)).toEqual({ schema, path: [0] });
  });

  it('places a field after a sibling, within its level', () => {
    const first = placeField(schema, [1, 1], -1);
    expect(first.path).toEqual([1, 0]);
    expect((getField(first.schema, [1]) as { fields: FieldDef[] }).fields.map(f => f.uid)).toEqual(['email', 'name']);
    const top = placeField(schema, [0], 1);
    expect(top).toEqual({ schema: [schema[1], schema[0]], path: [1] });
    expect(placeField(schema, [1], 0)).toEqual({ schema, path: [1] });   // already there
  });

  it('moves a field into a group, out of one, and between groups', () => {
    const wider: FieldDef[] = [...schema, text('phone'), { uid: 'office', displayName: 'Office', type: 'group', fields: [text('city')] }];
    const uids = (fields: FieldDef[]): unknown => fields.map(f => (f.type === 'group' ? { [f.uid]: uids(f.fields) } : f.uid));

    // Into a group, after its first field; the groups after it keep their places.
    const into = moveFieldTo(wider, [2], [1], 0);
    expect(uids(into.schema)).toEqual(['title', { contact: ['name', 'phone', 'email'] }, { office: ['city'] }]);
    expect(into.path).toEqual([1, 1]);

    // Into a group after it: its index shifts up once the field has left.
    const later = moveFieldTo(wider, [0], [3], -1);
    expect(uids(later.schema)).toEqual([{ contact: ['name', 'email'] }, 'phone', { office: ['title', 'city'] }]);
    expect(later.path).toEqual([2, 0]);

    // Out to the top level, and from one group to another.
    expect(uids(moveFieldTo(wider, [1, 1], [], 2).schema)).toEqual(['title', { contact: ['name'] }, 'phone', 'email', { office: ['city'] }]);
    expect(uids(moveFieldTo(wider, [3, 0], [1], 1).schema)).toEqual(['title', { contact: ['name', 'email', 'city'] }, 'phone', { office: [] }]);
  });

  it('gives a moved field a uid of its own where its own is taken', () => {
    const moved = moveFieldTo([...schema, text('name')], [2], [1], 1);
    expect((getField(moved.schema, [1]) as { fields: FieldDef[] }).fields.map(f => f.uid)).toEqual(['name', 'email', 'name_2']);
  });

  it('refuses moves that can’t work', () => {
    const blocks: FieldDef = { uid: 'sections', displayName: 'Sections', type: 'blocks', blocks: [
      { uid: 'hero', displayName: 'Hero', type: 'group', fields: [text('heading')] },
      { uid: 'quote', displayName: 'Quote', type: 'group', fields: [text('text')] },
    ] };
    const all: FieldDef[] = [...schema, blocks];
    expect(canMoveTo(all, [1], [1])).toBe(false);          // into itself
    expect(canMoveTo(all, [0], [1], 0)).toBe(false);       // the title field stays at the top
    expect(canMoveTo(all, [0], [1])).toBe(true);
    expect(canMoveTo(all, [0], [2])).toBe(false);          // among block types
    expect(canMoveTo(all, [2, 0], [1])).toBe(false);       // a block type out of its field
    expect(canMoveTo(all, [2, 0], [2])).toBe(true);        // …but reordered among them
    expect(canMoveTo(all, [0], [2, 1])).toBe(true);        // into a block type
    expect(canMoveTo(all, [2], [2, 0])).toBe(false);       // blocks inside a block type (and itself)
    expect(canMoveTo([...all, { ...blocks, uid: 'more' }], [3], [2, 0])).toBe(false);
    expect(canMoveTo([...all, { ...blocks, uid: 'pages', library: true }], [3], [1])).toBe(false);
    expect(canMoveTo(all, [0], [0])).toBe(false);          // a text field holds no fields
    expect(moveFieldTo(all, [1], [1, 0], -1)).toEqual({ schema: all, path: [1] });
  });

  it('offers the fields of sibling groups in "Place after", but not the group a field is in', () => {
    const wider: FieldDef[] = [...schema, text('phone')];
    const { choices, current } = placeChoices(wider, [2], 0);
    expect(choices.map(c => [c.label, c.inside])).toEqual([
      ['(At the start)', false], ['1. title', false], ['2. Contact', false], ['Contact: at the start', true], ['Contact › name', true], ['Contact › email', true],
    ]);
    expect(current).toBe('|1');
    expect(choices.find(c => c.label === 'Contact › name')).toMatchObject({ parentPath: [1], after: 0 });
    // The title field stays at the top; a group isn't offered itself.
    expect(placeChoices(wider, [0], 0).choices.some(c => c.inside)).toBe(false);
    expect(placeChoices(wider, [1], 0).choices.some(c => c.inside)).toBe(false);
    // Inside a group: its siblings there.
    expect(placeChoices(wider, [1, 1], 0).choices.map(c => c.label)).toEqual(['(At the start)', '1. name']);
  });

  it('records the moves of saved fields, from where they were saved', () => {
    const saved = new Set(['title', 'phase', 'g', 'g/y', 'h']);
    // phase into h, then into g: one move, from where it was saved. Back there: none.
    let moves = recordMove([], saved, ['phase'], ['h', 'phase']);
    expect(moves).toEqual([{ from: ['phase'], to: ['h', 'phase'] }]);
    moves = recordMove(moves, saved, ['h', 'phase'], ['g', 'phase']);
    expect(moves).toEqual([{ from: ['phase'], to: ['g', 'phase'] }]);
    expect(recordMove(moves, saved, ['g', 'phase'], ['phase'])).toEqual([]);

    // A group that moves carries the fields moved into it; one that leaves it is from where it was saved.
    moves = recordMove(moves, saved, ['g'], ['h', 'g']);
    expect(moves).toEqual([{ from: ['phase'], to: ['h', 'g', 'phase'] }, { from: ['g'], to: ['h', 'g'] }]);
    expect(originOf(moves, ['h', 'g', 'y'])).toEqual(['g', 'y']);
    moves = recordMove(moves, saved, ['h', 'g', 'y'], ['y']);
    expect(moves).toContainEqual({ from: ['g', 'y'], to: ['y'] });

    // New fields need none; renames and removals follow.
    expect(recordMove([], saved, ['fresh'], ['g', 'fresh'])).toEqual([]);
    expect(renameInMoves(moves, ['h', 'g'], ['h', 'group'])).toContainEqual({ from: ['phase'], to: ['h', 'group', 'phase'] });
    expect(dropMovesUnder(moves, ['h', 'g'])).toEqual([{ from: ['g', 'y'], to: ['y'] }]);
  });

  it('makes uids unique among siblings', () => {
    expect(uniqueUid('text', ['title'])).toBe('text');
    expect(uniqueUid('text', ['text', 'text_2'])).toBe('text_3');
  });

  it('tracks whether a uid still follows the display name', () => {
    const f: FieldDef = { uid: 'start_date', displayName: 'Start date', type: 'date' };
    expect(followsDisplayName(f, [f])).toBe(true);
    expect(followsDisplayName({ ...f, uid: 'kickoff' }, [f])).toBe(false);
  });

  it('keeps following through an empty display name (clear, then retype)', () => {
    // Clearing the name falls back to the type label, and that still counts as following.
    const cleared: FieldDef = { uid: 'number', displayName: '', type: 'number' };
    expect(uidFromName(cleared, [cleared])).toBe('number');
    expect(followsDisplayName(cleared, [cleared])).toBe(true);
  });

  it('suffixes a name-derived uid that a sibling already uses', () => {
    const a: FieldDef = { uid: 'text', displayName: 'Text', type: 'text' };
    const b: FieldDef = { uid: 'text_2', displayName: 'Text', type: 'text' };
    expect(uidFromName(b, [a, b])).toBe('text_2');
    expect(followsDisplayName(b, [a, b])).toBe(true);
  });

  it('builds uid chains for saved-field detection', () => {
    expect(uidChain(schema, [1, 1])).toBe('contact/email');
    expect([...allUidChains(schema)]).toEqual(['title', 'contact', 'contact/name', 'contact/email']);
  });

  it('maps validation issue paths to fields', () => {
    expect(issueTarget([2, 'fields', 0, 'uid'])).toEqual({ fieldPath: [2, 0], rest: ['uid'] });
    expect(issueTarget([0, 'options', 'choices', 1, 'value'])).toEqual({ fieldPath: [0], rest: ['options', 'choices', 1, 'value'] });
    expect(issueTarget([3, 'fields'])).toEqual({ fieldPath: [3], rest: ['fields'] });
    expect(issueTarget([])).toEqual({ fieldPath: [], rest: [] });
  });
});

describe('modular blocks in the tree', () => {
  const blocks: FieldDef = {
    uid: 'sections', displayName: 'Sections', type: 'blocks',
    blocks: [{ uid: 'hero', displayName: 'Hero', type: 'group', fields: [{ uid: 'heading', displayName: 'Heading', type: 'text' }] }],
  };
  const schema: FieldDef[] = [{ uid: 'title', displayName: 'Title', type: 'text' }, blocks];

  it('treats block types as the children of a blocks field', () => {
    expect(getField(schema, [1, 0])?.uid).toBe('hero');
    expect(getField(schema, [1, 0, 0])?.uid).toBe('heading');
    const added = appendField(schema, [1], { uid: 'quote', displayName: 'Quote', type: 'group', fields: [] });
    expect(added.path).toEqual([1, 1]);
    const renamed = updateField(added.schema, [1, 0, 0], f => ({ ...f, displayName: 'Big heading' }));
    expect(getField(renamed, [1, 0, 0])?.displayName).toBe('Big heading');
    expect(allUidChains(schema)).toEqual(new Set(['title', 'sections', 'sections/hero', 'sections/hero/heading']));
  });

  it('maps issue paths inside blocks to fields', () => {
    expect(issueTarget([1, 'blocks', 0, 'fields', 0, 'uid'])).toEqual({ fieldPath: [1, 0, 0], rest: ['uid'] });
  });
});

describe('copy and paste', () => {
  const group: FieldDef = { uid: 'contact', displayName: 'Contact', type: 'group', multiple: true, required: true, printAs: 'table', fields: [text('name')] };
  const blocks: FieldDef = {
    uid: 'sections', displayName: 'Sections', type: 'blocks',
    blocks: [{ uid: 'hero', displayName: 'Hero', type: 'group', titleField: 'heading', fields: [{ uid: 'heading', displayName: 'Heading', type: 'text' }] }],
  };
  const schema: FieldDef[] = [{ uid: 'title', displayName: 'Title', type: 'text', localized: true }, group, blocks];
  const hero = getField(schema, [2, 0])!;

  it('pastes a copy with a uid and name of its own where they are taken', () => {
    const pasted = pasteField(schema, schema[0]!, [], 'content-type', 0);
    expect(pasted.path).toEqual([1]);
    expect(pasted.schema[1]).toEqual({ uid: 'title_copy', displayName: 'Title (copy)', type: 'text', localized: true });
    expect(followsDisplayName(pasted.schema[1]!, pasted.schema)).toBe(true);
    // Again: the uid follows the name, which is taken too.
    const again = pasteField(pasted.schema, schema[0]!, [], 'content-type');
    expect(again.path).toEqual([4]);
    expect(again.schema[4]).toMatchObject({ uid: 'title_copy_2', displayName: 'Title (copy)' });
    // A uid of its own (not from the name) stays, made unique.
    const custom: FieldDef = { uid: 'headline', displayName: 'Title', type: 'text' };
    expect(pasteField(schema, custom, [], 'content-type').schema[3]).toMatchObject({ uid: 'headline', displayName: 'Title (copy)' });
    expect(pasteField([custom], custom, [], 'content-type').schema[1]).toMatchObject({ uid: 'headline_2', displayName: 'Title (copy)' });
    // Elsewhere, unchanged; nothing is shared with the original.
    const inGroup = pasteField(schema, group, [1], 'content-type', -1);
    expect(inGroup.path).toEqual([1, 0]);
    expect(getField(inGroup.schema, [1, 0])).toEqual(group);
    expect(getField(inGroup.schema, [1, 0])).not.toBe(group);
    expect(schema[1]).toBe(group);
  });

  it('makes a group a block type in a blocks field, and a block type a group elsewhere', () => {
    expect(pasteProblem(schema, group, [2], 'content-type')).toBeNull();
    const asBlock = pasteField(schema, group, [2], 'content-type');
    expect(getField(asBlock.schema, asBlock.path)).toEqual({ uid: 'contact', displayName: 'Contact', type: 'group', fields: [text('name')] });
    expect(getField(pasteField(schema, hero, [2], 'content-type').schema, [2, 1])).toMatchObject({ uid: 'hero_copy', titleField: 'heading' });

    const asGroup = pasteField(schema, hero, [], 'content-type');
    expect(getField(asGroup.schema, asGroup.path)).toEqual({ uid: 'hero', displayName: 'Hero', type: 'group', fields: [hero.type === 'group' && hero.fields[0]] });
    expect(pasteProblem(schema, schema[0]!, [2], 'content-type')).toMatch(/Only a group or a block type/);
    expect(pasteProblem(schema, schema[0]!, [0], 'content-type')).toMatch(/only be pasted into a group/);
  });

  it('keeps "Start new section" only on block types', () => {
    const heading = { uid: 'heading', displayName: 'Heading', type: 'group', startsSection: true, fields: [text('text')] } as FieldDef;
    expect(getField(pasteField(schema, heading, [2], 'content-type').schema, [2, 1])).toMatchObject({ uid: 'heading', startsSection: true });
    expect(getField(pasteField(schema, heading, [], 'content-type').schema, [3])).toEqual({ uid: 'heading', displayName: 'Heading', type: 'group', fields: [text('text')] });
  });

  it('keeps unique only at the top level of a content type', () => {
    const sku: FieldDef = { uid: 'sku', displayName: 'SKU', type: 'text', unique: true };
    expect(getField(pasteField(schema, sku, [], 'content-type').schema, [3])).toEqual(sku);
    expect(getField(pasteField(schema, sku, [1], 'content-type').schema, [1, 1])).toEqual({ uid: 'sku', displayName: 'SKU', type: 'text' });
    expect(pasteField([], sku, [], 'global-field').schema[0]).toEqual({ uid: 'sku', displayName: 'SKU', type: 'text' });
  });

  it('keeps translatable only at the top level', () => {
    expect(getField(pasteField(schema, schema[0]!, [1], 'content-type').schema, [1, 1])).not.toHaveProperty('localized');
    expect(pasteField(schema, schema[0]!, [], 'section').schema[3]).not.toHaveProperty('localized');
    expect(pasteField(schema, schema[0]!, [], 'global-field').schema[3]).toHaveProperty('localized', true);
  });

  it('refuses what the schema would refuse there', () => {
    const ref: FieldDef = { uid: 'author', displayName: 'Author', type: 'reference', refTo: ['person'] };
    const holder: FieldDef = { uid: 'meta', displayName: 'Meta', type: 'group', fields: [ref] };
    const global: FieldDef = { uid: 'address', displayName: 'Address', type: 'global_field', globalFieldUid: 'address' };
    expect(pasteProblem(schema, holder, [], 'content-type')).toBeNull();
    expect(pasteProblem(schema, holder, [], 'section')).toMatch(/can’t link/);
    expect(pasteProblem(schema, blocks, [], 'section')).toMatch(/section can’t contain a modular blocks/);
    expect(pasteProblem(schema, blocks, [], 'global-field')).toMatch(/global field can’t contain a modular blocks/);
    expect(pasteProblem(schema, global, [], 'global-field')).toMatch(/can’t contain a global field/);
    expect(pasteProblem(schema, global, [1], 'content-type')).toBeNull();
    // No blocks inside a block type (or as one).
    expect(pasteProblem(schema, blocks, [1], 'content-type')).toBeNull();
    expect(pasteProblem(schema, blocks, [2, 0], 'content-type')).toMatch(/another modular blocks/);
    expect(pasteProblem(schema, { ...group, fields: [blocks] } as FieldDef, [2], 'content-type')).toMatch(/another modular blocks/);
    // The team's sections: one field, at the top level, and never pasted into.
    const library: FieldDef = { uid: 'pages', displayName: 'Pages', type: 'blocks', library: true, blocks: [] };
    expect(pasteProblem(schema, library, [], 'content-type')).toBeNull();
    expect(pasteProblem(schema, library, [1], 'content-type')).toMatch(/top-level/);
    expect(pasteProblem([library], library, [], 'content-type')).toMatch(/Only one field/);
    expect(pasteProblem([library], group, [0], 'content-type')).toMatch(/team’s sections/);
  });
});

describe('reusable blocks in the tree', () => {
  const media = { uid: 'media', displayName: 'Media', type: 'group' as const, fields: [text('caption'), { uid: 'extra', displayName: 'Extra', type: 'group' as const, fields: [text('note')] }], source: { uid: 'media_panel', version: 2 } };
  const schema: FieldDef[] = [
    text('title'),
    { uid: 'body', displayName: 'Body', type: 'blocks', blocks: [{ uid: 'quote', displayName: 'Quote', type: 'group', fields: [text('text')] }, media] },
    { uid: 'box', displayName: 'Box', type: 'group', fields: [text('inside')] },
  ];

  it('knows which fields belong to a reusable block', () => {
    expect(inReusableBlock(schema, [1, 1, 0])).toBe(true);
    expect(inReusableBlock(schema, [1, 1, 1, 0])).toBe(true);
    // The block type itself is the content type's: its name and help text can change.
    expect(inReusableBlock(schema, [1, 1])).toBe(false);
    expect(inReusableBlock(schema, [1, 0, 0])).toBe(false);
    expect(inReusableBlock(schema, [0])).toBe(false);
  });

  it('keeps fields from moving into or out of a reusable block', () => {
    expect(canMoveTo(schema, [2, 0], [1, 1])).toBe(false);
    expect(canMoveTo(schema, [1, 1, 0], [2])).toBe(false);
    expect(canMoveTo(schema, [1, 1, 0], [1, 1, 1])).toBe(false);
    // The block type moves among the others.
    expect(canMoveTo(schema, [1, 1], [1])).toBe(true);
  });

  it('refuses a paste into a reusable block', () => {
    expect(pasteProblem(schema, text('more'), [1, 1], 'content-type')).toBe('The fields of a reusable block are changed in the reusable block');
    expect(pasteProblem(schema, text('more'), [1, 1, 1], 'content-type')).toBe('The fields of a reusable block are changed in the reusable block');
    expect(pasteProblem(schema, text('more'), [1, 0], 'content-type')).toBeNull();
  });

  it('pastes a copy of a reusable block as a block type of its own', () => {
    const pasted = pasteField(schema, media, [1], 'content-type');
    expect(getField(pasted.schema, pasted.path)).toEqual({ uid: 'media_copy', displayName: 'Media (copy)', type: 'group', fields: media.fields });
  });

  it('applies a reusable block’s own rules to what’s pasted into one', () => {
    const blocks: FieldDef = { uid: 'inner', displayName: 'Inner', type: 'blocks', blocks: [] };
    const global: FieldDef = { uid: 'addr', displayName: 'Address', type: 'global_field', globalFieldUid: 'address' };
    expect(pasteProblem([text('a')], blocks, [], 'reusable-block')).toBe('A reusable block can’t contain a modular blocks field');
    expect(pasteProblem([text('a')], global, [], 'reusable-block')).toBe('A reusable block can’t contain a global field');
    expect(pasteProblem([text('a')], { uid: 'who', displayName: 'Who', type: 'reference', refTo: ['person'] }, [], 'reusable-block')).toBeNull();
    const pasted = pasteField([text('a')], { ...text('name'), localized: true }, [], 'reusable-block');
    expect(getField(pasted.schema, pasted.path)).toEqual(text('name'));
  });
});

describe('block groups in the tree', () => {
  const option = (uid: string) => ({ uid, displayName: uid, type: 'group' as const, fields: [text(uid)], fromGroup: true });
  const schema: FieldDef[] = [
    text('title'),
    { uid: 'body', displayName: 'Body', type: 'blocks', group: { uid: 'content_blocks', version: 1 }, blocks: [option('text'), option('table'), { uid: 'quote', displayName: 'Quote', type: 'group', fields: [text('quote')] }] },
    { uid: 'box', displayName: 'Box', type: 'group', fields: [text('inside')] },
  ];

  it('knows which block types and fields are a block group’s', () => {
    expect(isGroupOption(schema, [1, 0])).toBe(true);
    expect(inBlockGroup(schema, [1, 0])).toBe(true);
    expect(inBlockGroup(schema, [1, 0, 0])).toBe(true);
    // The field's own options are its own.
    expect(isGroupOption(schema, [1, 2])).toBe(false);
    expect(inBlockGroup(schema, [1, 2, 0])).toBe(false);
    expect(inBlockGroup(schema, [1])).toBe(false);
  });

  it('keeps the group’s options and their fields where the group puts them', () => {
    expect(canMoveTo(schema, [1, 0, 0], [2])).toBe(false);
    expect(canMoveTo(schema, [2, 0], [1, 0])).toBe(false);
    expect(canMoveTo(schema, [1, 0], [1])).toBe(false);
    expect(canMoveTo(schema, [1, 2], [1])).toBe(true);
  });

  it('refuses a paste into a group’s option, but takes an option of the field’s own', () => {
    expect(pasteProblem(schema, text('more'), [1, 0], 'content-type')).toBe('The options of a block group are changed in the block group');
    expect(pasteProblem(schema, { uid: 'note', displayName: 'Note', type: 'group', fields: [text('note')] }, [1], 'content-type')).toBeNull();
  });

  it('pastes a copy of a group’s option, or of a field using a group, as fields of their own', () => {
    const pastedOption = pasteField(schema, option('text'), [1], 'content-type');
    expect(getField(pastedOption.schema, pastedOption.path)).toEqual({ uid: 'text_copy', displayName: 'text (copy)', type: 'group', fields: [text('text')] });
    const pastedField = pasteField(schema, schema[1]!, [], 'content-type');
    const copy = getField(pastedField.schema, pastedField.path) as BlocksField;
    expect(copy.group).toBeUndefined();
    expect(copy.blocks.every(b => b.fromGroup === undefined)).toBe(true);
  });
});

describe('Auto ID fields in the tree', () => {
  const auto: FieldDef = { uid: 'id', displayName: 'ID', type: 'auto_id', options: { prefix: 'CAD', digits: 1 } };
  const parent: FieldDef = { uid: 'parent', displayName: 'Parent ID', type: 'parent_id' };
  const children: FieldDef = { uid: 'children', displayName: 'Child IDs', type: 'child_ids' };
  const tasks: FieldDef = { uid: 'tasks', displayName: 'Tasks', type: 'group', multiple: true, fields: [text('name'), auto] };
  const empty: FieldDef = { uid: 'items', displayName: 'Items', type: 'group', multiple: true, fields: [text('name')] };
  const inner: FieldDef = { uid: 'inner', displayName: 'Inner', type: 'group', multiple: true, fields: [text('name')] };
  const outer: FieldDef = { uid: 'outer', displayName: 'Outer', type: 'group', multiple: true, fields: [inner] };
  const blocks: BlocksField = {
    uid: 'sections', displayName: 'Sections', type: 'blocks',
    blocks: [{ uid: 'step', displayName: 'Step', type: 'group', fields: [{ ...inner, uid: 'page' }] }],
  };

  it('tells a list that sits inside another list or a block type from one that doesn’t', () => {
    expect(inOuterList([tasks, empty], [0])).toBe(false);
    expect(inOuterList([outer], [0, 0])).toBe(true);
    expect(inOuterList([{ uid: 'meta', displayName: 'Meta', type: 'group', fields: [inner] }], [0, 0])).toBe(false);
    expect(inOuterList([blocks], [0, 0, 0])).toBe(true);
  });

  it('pastes the ID fields only directly into a content type’s list of groups', () => {
    expect(pasteProblem([empty], auto, [0], 'content-type')).toBeNull();
    expect(pasteProblem([empty], auto, [0], 'section')).toBe('Auto ID fields belong to a content type');
    expect(pasteProblem([empty], auto, [], 'content-type')).toBe('Auto ID fields go directly in a list of groups');
    expect(pasteProblem([{ ...empty, multiple: undefined }], auto, [0], 'content-type')).toBe('Auto ID fields go directly in a list of groups');
    expect(pasteProblem([outer], auto, [0, 0], 'content-type')).toBe('Auto ID fields go directly in a list of groups');
    expect(pasteProblem([blocks], auto, [0, 0, 0], 'content-type')).toBe('Auto ID fields go directly in a list of groups');
  });

  it('pastes one of each per list, Parent ID and Child IDs only with an Auto ID', () => {
    expect(pasteProblem([tasks], auto, [0], 'content-type')).toBe('A list can have one Auto ID');
    expect(pasteProblem([tasks, parent], parent, [0], 'content-type')).toBeNull();
    expect(pasteProblem([empty], parent, [0], 'content-type')).toBe('Add an Auto ID to this list first');
    expect(pasteProblem([tasks], parent, [0], 'content-type')).toBeNull();
    expect(pasteProblem([tasks, { ...tasks, uid: 'other' }], children, [0], 'content-type')).toBeNull();
    const twice = pasteField([tasks], parent, [0], 'content-type');
    expect(pasteProblem(twice.schema, parent, [0], 'content-type')).toBe('A list can have one Parent ID');
    expect(pasteProblem(twice.schema, children, [0], 'content-type')).toBeNull();
  });

  it('pastes an Auto ID with its settings, and a uid of its own when "id" is taken', () => {
    const pasted = pasteField([empty], auto, [0], 'content-type');
    expect(getField(pasted.schema, pasted.path)).toEqual(auto);
    const again = pasteField(pasted.schema, auto, [0], 'content-type');
    expect(getField(again.schema, again.path)).toMatchObject({ uid: 'id_copy', displayName: 'ID (copy)', type: 'auto_id' });
  });

  it('pastes a field that holds ID fields only where its list still sits directly in a content type', () => {
    const where = 'A list with Auto IDs can’t go inside another list or modular blocks';
    const meta: FieldDef = { uid: 'meta', displayName: 'Meta', type: 'group', fields: [text('name')] };
    const cards: FieldDef = { uid: 'cards', displayName: 'Cards', type: 'group', multiple: true, fields: [meta] };
    const plan: FieldDef = { uid: 'plan', displayName: 'Plan', type: 'group', fields: [tasks] };
    const schema = [meta, empty, blocks, cards, { ...meta, uid: 'lang', localized: true }];
    expect(pasteProblem(schema, tasks, [], 'content-type')).toBeNull();
    expect(pasteProblem(schema, tasks, [0], 'content-type')).toBeNull();
    expect(pasteProblem(schema, plan, [0], 'content-type')).toBeNull();
    expect(pasteProblem(schema, tasks, [1], 'content-type')).toBe(where);
    expect(pasteProblem(schema, plan, [1], 'content-type')).toBe(where);
    expect(pasteProblem(schema, tasks, [2], 'content-type')).toBe(where);
    expect(pasteProblem(schema, tasks, [2, 0], 'content-type')).toBe(where);
    expect(pasteProblem(schema, tasks, [3, 0], 'content-type')).toBe(where);
    expect(pasteProblem(schema, tasks, [4], 'content-type')).toBe('A list with Auto IDs can’t be translatable');
    expect(pasteProblem([meta], tasks, [], 'global-field')).toBe('Auto ID fields belong to a content type');
    expect(pasteProblem([meta], plan, [0], 'section')).toBe('Auto ID fields belong to a content type');
  });
});
