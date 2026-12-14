import { describe, expect, it } from 'vitest';
import { BLOCK_PAGE_SIZE, blockSections, sectionOf, sectionsWithProblems } from './blockSections';
import { validateSchema, type BlocksField, type FieldDef } from './fields';
import { validateBlockGroup } from './blockGroups';

const field: BlocksField = {
  uid: 'body', displayName: 'Body', type: 'blocks',
  blocks: [
    { uid: 'h1', displayName: 'H1 header', type: 'group', titleField: 'text', startsSection: true, fields: [{ uid: 'text', displayName: 'Text', type: 'text' }] },
    { uid: 'h2', displayName: 'H2 header', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'text' }] },
    { uid: 'para', displayName: 'Body text', type: 'group', fields: [{ uid: 'body', displayName: 'Body', type: 'multiline' }] },
  ],
};
const unmarked: BlocksField = { ...field, blocks: field.blocks.map(b => ({ ...b, startsSection: false })) };
const block = (type: string, extra: Record<string, unknown> = {}) => ({ _block: type, ...extra });

describe('blockSections', () => {
  it('starts a section at each block whose type starts one, named by its title', () => {
    const items = [block('h1', { text: 'Overview' }), block('para'), block('h2'), block('h1', { text: '  ' }), block('para')];
    expect(blockSections(field, items)).toEqual([
      { start: 0, end: 3, label: 'Overview' },
      { start: 3, end: 5, label: 'H1 header' },
    ]);
  });

  it('keeps blocks before the first boundary as an opening section', () => {
    expect(blockSections(field, [block('para'), block('h2'), block('h1', { text: 'Results' })])).toEqual([
      { start: 0, end: 2, label: 'Opening blocks' },
      { start: 2, end: 3, label: 'Results' },
    ]);
  });

  it('pages the blocks in fixed sizes when no block in the list starts a section', () => {
    const items = Array.from({ length: BLOCK_PAGE_SIZE * 2 + 3 }, () => block('para'));
    expect(blockSections(unmarked, items)).toEqual([
      { start: 0, end: 10, label: 'Blocks 1–10' },
      { start: 10, end: 20, label: 'Blocks 11–20' },
      { start: 20, end: 23, label: 'Blocks 21–23' },
    ]);
    expect(blockSections(field, [block('para'), block('h2')])).toEqual([{ start: 0, end: 2, label: 'Blocks 1–2' }]);
  });

  it('shows a section longer than BLOCK_PAGE_SIZE in numbered parts of that size', () => {
    const paras = (n: number) => Array.from({ length: n }, () => block('para'));
    const items = [...paras(12), block('h1', { text: 'Results' }), ...paras(20), block('h1', { text: 'End' }), ...paras(9)];
    const sections = blockSections(field, items);
    expect(sections).toEqual([
      { start: 0, end: 10, label: 'Opening blocks, part 1 of 2' },
      { start: 10, end: 12, label: 'Opening blocks, part 2 of 2' },
      { start: 12, end: 22, label: 'Results, part 1 of 3' },
      { start: 22, end: 32, label: 'Results, part 2 of 3' },
      { start: 32, end: 33, label: 'Results, part 3 of 3' },
      { start: 33, end: 43, label: 'End' },
    ]);
    expect(Math.max(...sections.map(s => s.end - s.start))).toBe(BLOCK_PAGE_SIZE);
    expect(sectionOf(sections, 25)).toBe(3);
    expect(sectionsWithProblems(sections, 'body', { 'body.11.body': 'Required', 'body.40.body': 'Required' })).toEqual([1, 5]);
  });

  it('copes with no blocks and with blocks of removed types', () => {
    expect(blockSections(field, [])).toEqual([]);
    expect(blockSections(field, [block('gone'), block('h1'), 'junk'])).toEqual([
      { start: 0, end: 1, label: 'Opening blocks' },
      { start: 1, end: 3, label: 'H1 header' },
    ]);
  });

  it('finds the section holding a block, and the sections with problems', () => {
    const sections = blockSections(field, [block('h1'), block('para'), block('h1'), block('para')]);
    expect(sectionOf(sections, 0)).toBe(0);
    expect(sectionOf(sections, 3)).toBe(1);
    expect(sectionOf(sections, 9)).toBe(1);
    expect(sectionOf([], 0)).toBe(0);
    expect(sectionsWithProblems(sections, 'body', { 'body.3.body': 'Required', 'bodyx.0': 'x', title: 'Required' })).toEqual([1]);
    expect(sectionsWithProblems(sections, 'group.body', { 'group.body.1': 'Unknown block' })).toEqual([0]);
  });
});

describe('"Start new section" on block types', () => {
  it('is kept by content type and block group validation, and must be true or false', () => {
    expect(validateSchema([field]).schema?.[0]).toEqual(field);
    const bad = validateSchema([{ ...field, blocks: [{ ...field.blocks[0]!, startsSection: 'yes' }] }] as unknown as FieldDef[]);
    expect(bad.schema).toBeNull();
    expect(validateBlockGroup(field.blocks).blocks?.[0]?.startsSection).toBe(true);
  });

  it('is only for block types, not groups', () => {
    const group = { uid: 'g', displayName: 'G', type: 'group', startsSection: true, fields: [{ uid: 'a', displayName: 'A', type: 'text' }] };
    expect(validateSchema([group] as unknown as FieldDef[]).schema).toBeNull();
  });
});
