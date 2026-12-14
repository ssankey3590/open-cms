// Block groups: sets of block options offered by many modular blocks fields, each field at
// a version of the group, plus options of its own; updating the fields chosen, with the
// values of moved fields moving along; groups owned by one content type.
import { describe, expect, it } from 'vitest';
import type { BlockDef, BlocksField, FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const text = (uid: string, displayName = uid): FieldDef => ({ uid, displayName, type: 'text' });
const block = (uid: string, displayName: string, fields: FieldDef[]): BlockDef => ({ uid, displayName, type: 'group', fields });
const textBlock = block('text', 'Text', [text('body', 'Body')]);
const tableBlock = block('table', 'Table', [{ uid: 'table', displayName: 'Table', type: 'table' }]);
const diagramBlock = block('diagram', 'Diagram', [{ uid: 'diagram', displayName: 'Diagram', type: 'diagram' }]);

async function setup() {
  const owner = await createUser();
  const editor = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner'], [editor, 'editor']]);
  const cookies = { owner: await cookieFor(owner), editor: await cookieFor(editor) };
  const base = `/api/projects/${project._id}`;
  const as = (who: keyof typeof cookies = 'owner') => ({
    get: (p: string) => api().get(base + p).set('Cookie', cookies[who]),
    post: (p: string, b: object = {}) => api().post(base + p).set('Cookie', cookies[who]).send(b),
    put: (p: string, b: object) => api().put(base + p).set('Cookie', cookies[who]).send(b),
    del: (p: string) => api().delete(base + p).set('Cookie', cookies[who]),
  });
  await as().post('/block-groups', { title: 'Content blocks', blocks: [textBlock, tableBlock] }).expect(201);
  // Two steps' blocks fields use the group; the second has an option of its own.
  const schema: FieldDef[] = [
    { uid: 'title', displayName: 'Title', type: 'text', required: true },
    { uid: 'intro', displayName: 'Introduction', type: 'blocks', group: { uid: 'content_blocks', version: 1 }, blocks: [] },
    { uid: 'details', displayName: 'Details', type: 'blocks', group: { uid: 'content_blocks', version: 1 }, blocks: [block('quote', 'Quote', [text('quote', 'Quote')])] },
  ];
  await as().post('/content-types', { title: 'Report', schema }).expect(201);
  return { as, project };
}

const blocksOf = (ct: { schema: FieldDef[] }, i: number) => (ct.schema[i] as BlocksField).blocks;
const uidsOf = (blocks: BlockDef[]) => blocks.map(b => `${b.uid}${b.fromGroup ? '*' : ''}`);

describe('block groups', () => {
  it('gives every field using the group its options, ahead of the field’s own', async () => {
    const { as } = await setup();
    const ct = (await as().get('/content-types/report').expect(200)).body;
    expect(uidsOf(blocksOf(ct, 1))).toEqual(['text*', 'table*']);
    expect(uidsOf(blocksOf(ct, 2))).toEqual(['text*', 'table*', 'quote']);
    const group = (await as().get('/block-groups/content_blocks').expect(200)).body;
    expect(group.usedBy).toEqual([{
      uid: 'report', title: 'Report', version: 1, uses: [
        { label: 'Introduction', chain: ['intro'], version: 1, localBlocks: [] },
        { label: 'Details', chain: ['details'], version: 1, localBlocks: ['Quote'] },
      ],
    }]);
  });

  it('keeps which block types start a section, in the group and in the content type’s own options', async () => {
    const { as } = await setup();
    const heading = { ...block('heading', 'Heading', [text('text', 'Text')]), titleField: 'text', startsSection: true };
    await as().put('/block-groups/content_blocks', { title: 'Content blocks', blocks: [heading, textBlock, tableBlock], version: 1 }).expect(200);
    expect((await as().get('/block-groups/content_blocks').expect(200)).body.blocks[0].startsSection).toBe(true);
    await as().post('/block-groups/content_blocks/apply', { contentTypes: ['report'] }).expect(200);
    const ct = (await as().get('/content-types/report').expect(200)).body;
    expect(blocksOf(ct, 1).map(b => [b.uid, b.startsSection ?? false])).toEqual([['heading', true], ['text', false], ['table', false]]);

    // The content type's own option, set and cleared in the builder.
    const schema = structuredClone(ct.schema) as FieldDef[];
    (schema[2] as BlocksField).blocks.find(b => b.uid === 'quote')!.startsSection = true;
    const saved = (await as().put('/content-types/report', { title: 'Report', titleField: 'title', schema, version: ct.version }).expect(200)).body;
    expect(blocksOf(saved, 2).find(b => b.uid === 'quote')?.startsSection).toBe(true);
    (schema[2] as BlocksField).blocks.find(b => b.uid === 'quote')!.startsSection = 'yes' as unknown as boolean;
    await as().put('/content-types/report', { title: 'Report', titleField: 'title', schema, version: saved.version }).expect(400);
  });

  it('saves a new version and changes no content type until the fields chosen are updated', async () => {
    const { as } = await setup();
    await as().put('/block-groups/content_blocks', { title: 'Content blocks', blocks: [textBlock, tableBlock, diagramBlock], version: 1 }).expect(200);
    expect((await as().get('/content-types/report').expect(200)).body.version).toBe(1);

    const updates = (await as().get('/block-groups/content_blocks/updates').expect(200)).body;
    expect(updates.contentTypes).toEqual([expect.objectContaining({
      uid: 'report', fields: [{ label: 'Introduction', chain: ['intro'], version: 1 }, { label: 'Details', chain: ['details'], version: 1 }],
      changes: [
        { path: 'Introduction', message: 'Block type "Diagram" added', breaking: false },
        { path: 'Details', message: 'Block type "Diagram" added', breaking: false },
      ],
      entryCount: 0,
    })]);

    const res = await as().post('/block-groups/content_blocks/apply', { fields: [{ contentType: 'report', chain: ['details'] }] }).expect(200);
    expect(res.body).toEqual({ uid: 'content_blocks', version: 2, updated: [{ uid: 'report', title: 'Report', version: 2, fields: ['Details'] }] });
    const ct = (await as().get('/content-types/report').expect(200)).body;
    expect(uidsOf(blocksOf(ct, 1))).toEqual(['text*', 'table*']);
    expect(uidsOf(blocksOf(ct, 2))).toEqual(['text*', 'table*', 'diagram*', 'quote']);
    const versions = await collections().contentTypeVersions.find({ contentTypeUid: 'report' }).sort({ version: 1 }).toArray();
    expect(versions.map(v => v.reason)).toEqual(['created', 'block_group_updated']);

    // Then the rest.
    await as().post('/block-groups/content_blocks/apply', {}).expect(200);
    expect(uidsOf(blocksOf((await as().get('/content-types/report').expect(200)).body, 1))).toEqual(['text*', 'table*', 'diagram*']);
  });

  it('moves values of fields moved in the group, and asks before changes that could affect entries', async () => {
    const { as } = await setup();
    const entry = (await as().post('/entries', { contentType: 'report', fields: { title: 'Q1', intro: [{ _block: 'text', body: 'Hello' }] } }).expect(201)).body;
    const moved = block('text', 'Text', [{ uid: 'content', displayName: 'Content', type: 'group', fields: [text('body', 'Body')] }]);
    await as().put('/block-groups/content_blocks', { title: 'Content blocks', blocks: [moved], version: 1, moves: [{ from: ['text', 'body'], to: ['text', 'content', 'body'] }] }).expect(200);

    const asked = await as().post('/block-groups/content_blocks/apply', { contentTypes: ['report'] }).expect(409);
    expect(asked.body.details.code).toBe('breaking_changes');
    expect(asked.body.details.changes.map((c: { path: string }) => c.path)).toEqual(['Report › Introduction', 'Report › Details']);
    expect((await as().get('/content-types/report').expect(200)).body.version).toBe(1);

    await as().post('/block-groups/content_blocks/apply', { contentTypes: ['report'], acknowledgeBreakingChanges: true }).expect(200);
    expect((await as().get(`/entries/${entry.id}`).expect(200)).body.fields.intro).toEqual([{ _block: 'text', content: { body: 'Hello' } }]);
  });

  it('keeps a field’s own options and its group in step when the content type is saved', async () => {
    const { as } = await setup();
    const ct = (await as().get('/content-types/report').expect(200)).body;
    const schema = structuredClone(ct.schema) as FieldDef[];
    // A changed group option is put back; a new option of the field's own stays.
    (schema[1] as BlocksField).blocks[0]!.displayName = 'Renamed';
    (schema[1] as BlocksField).blocks.push(diagramBlock);
    await as().put('/content-types/report', { title: 'Report', titleField: 'title', schema, version: 1 }).expect(200);
    const saved = (await as().get('/content-types/report').expect(200)).body;
    expect(blocksOf(saved, 1).map(b => b.displayName)).toEqual(['Text', 'Table', 'Diagram']);
    expect(uidsOf(blocksOf(saved, 1))).toEqual(['text*', 'table*', 'diagram']);

    // Detached: the options become the field's own.
    const detached = structuredClone(saved.schema) as FieldDef[];
    delete (detached[1] as BlocksField).group;
    await as().put('/content-types/report', { title: 'Report', titleField: 'title', schema: detached, version: 2 }).expect(200);
    expect(uidsOf(blocksOf((await as().get('/content-types/report').expect(200)).body, 1))).toEqual(['text', 'table', 'diagram']);
  });

  it('lets only the content type that owns a group use it', async () => {
    const { as } = await setup();
    await as().post('/block-groups', { title: 'Report only', contentType: 'report', blocks: [textBlock] }).expect(201);
    const other: FieldDef[] = [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'body', displayName: 'Body', type: 'blocks', group: { uid: 'report_only', version: 1 }, blocks: [] },
    ];
    const refused = await as().post('/content-types', { title: 'Article', schema: other }).expect(400);
    expect(refused.body.details.issues).toEqual([{ path: [1, 'group'], message: 'The block group "report_only" belongs to another content type' }]);

    // Narrowing a group used elsewhere is refused.
    const shared = [other[0]!, { ...other[1]!, group: { uid: 'content_blocks', version: 1 } }];
    await as().post('/content-types', { title: 'Article', schema: shared }).expect(201);
    const narrowed = await as().put('/block-groups/content_blocks', { title: 'Content blocks', contentType: 'report', blocks: [textBlock, tableBlock], version: 1 }).expect(409);
    expect(narrowed.body.details).toEqual({ code: 'used_elsewhere', by: ['Article'] });
    expect((await as().get('/block-groups').expect(200)).body.map((g: { uid: string; contentType: string | null }) => [g.uid, g.contentType]))
      .toEqual([['content_blocks', null], ['report_only', 'report']]);
    await as().post('/block-groups', { title: 'Nowhere', contentType: 'missing', blocks: [textBlock] }).expect(400);
  });

  it('refuses to delete a group in use, and deletes a content type’s own groups with it', async () => {
    const { as } = await setup();
    const refused = await as().del('/block-groups/content_blocks').expect(409);
    expect(refused.body.error).toMatch(/Report/);
    await as().post('/block-groups', { title: 'Report only', contentType: 'report', blocks: [textBlock] }).expect(201);
    await as().del('/content-types/report').expect(204);
    expect((await as().get('/block-groups').expect(200)).body.map((g: { uid: string }) => g.uid)).toEqual(['content_blocks']);
    await as().del('/block-groups/content_blocks').expect(204);
    expect(await collections().blockGroupVersions.countDocuments({})).toBe(0);
  });

  it('needs the right to manage reusable blocks, and to manage content types to update them', async () => {
    const { as } = await setup();
    await as('editor').get('/block-groups').expect(200);
    await as('editor').post('/block-groups', { title: 'Mine', blocks: [textBlock] }).expect(403);
    await as('editor').post('/block-groups/content_blocks/apply', {}).expect(403);
    await as().put('/block-groups/content_blocks', { title: 'Content blocks', blocks: [textBlock], version: 7 }).expect(409);
  });
});
