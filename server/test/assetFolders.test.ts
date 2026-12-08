import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { collections } from '../src/db/mongo';
import { memoryStore, setStore } from '../src/services/storage';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

beforeEach(() => setStore(memoryStore()));
afterEach(() => setStore(null));

const png = () => sharp({ create: { width: 8, height: 8, channels: 3, background: '#1a5276' } }).png().toBuffer();

async function setup() {
  const users = { owner: await createUser(), author: await createUser(), subscriber: await createUser() };
  const team = await createTeam();
  const project = await createProject(team._id, [[users.owner, 'owner'], [users.author, 'author'], [users.subscriber, 'subscriber']]);
  const other = await createProject(team._id, [[users.owner, 'owner']]);
  const as = async (u: { _id: unknown }, b = `/api/projects/${project._id}`) => {
    const cookie = await cookieFor(u as never);
    return {
      get: (p: string) => api().get(b + p).set('Cookie', cookie),
      post: (p: string, body: object = {}) => api().post(b + p).set('Cookie', cookie).send(body),
      patch: (p: string, body: object) => api().patch(b + p).set('Cookie', cookie).send(body),
      del: (p: string) => api().delete(b + p).set('Cookie', cookie),
      upload: async (filename: string, path = '/assets') =>
        api().post(b + path).set('Cookie', cookie).set('Content-Type', 'image/png').set('X-Filename', encodeURIComponent(filename)).send(await png()),
    };
  };
  return {
    owner: await as(users.owner), author: await as(users.author), subscriber: await as(users.subscriber),
    elsewhere: await as(users.owner, `/api/projects/${other._id}`), project,
  };
}

const names = (res: { body: { items: { filename: string }[] } }) => res.body.items.map(a => a.filename);

describe('asset folders', () => {
  it('creates, lists with counts, renames and deletes folders', async () => {
    const { author, subscriber } = await setup();
    const logos = await author.post('/asset-folders', { name: '  Logos ' });
    expect(logos.status).toBe(201);
    expect(logos.body).toMatchObject({ name: 'Logos', assets: 0 });
    await author.post('/asset-folders', { name: 'Brochures' }).expect(201);
    expect((await author.upload('mark.png', `/assets?folder=${logos.body.id}`)).status).toBe(201);
    expect((await author.upload('loose.png')).status).toBe(201);

    const list = await subscriber.get('/asset-folders').expect(200);
    expect(list.body).toMatchObject({ unfiled: 1, total: 2, items: [{ name: 'Brochures', assets: 0 }, { name: 'Logos', assets: 1 }] });

    const renamed = await author.patch(`/asset-folders/${logos.body.id}`, { name: 'Brand' }).expect(200);
    expect(renamed.body).toMatchObject({ id: logos.body.id, name: 'Brand', assets: 1 });

    const audit = await collections().auditLog.find({ action: { $regex: /^asset_folder\./ } }).sort({ _id: 1 }).toArray();
    expect(audit.map(a => a.action)).toEqual(['asset_folder.created', 'asset_folder.created', 'asset_folder.renamed']);
    expect(audit[2]!.details).toEqual({ from: 'Logos', to: 'Brand' });
  });

  it('keeps names unique regardless of case and checks them', async () => {
    const { author } = await setup();
    const a = await author.post('/asset-folders', { name: 'Logos' }).expect(201);
    const dup = await author.post('/asset-folders', { name: 'LOGOS' });
    expect(dup.status).toBe(409);
    expect(dup.body.details).toMatchObject({ code: 'folder_exists' });
    const b = await author.post('/asset-folders', { name: 'Photos' }).expect(201);
    expect((await author.patch(`/asset-folders/${b.body.id}`, { name: 'logos' })).status).toBe(409);
    // Changing only the case of its own name is fine.
    await author.patch(`/asset-folders/${a.body.id}`, { name: 'LOGOS' }).expect(200);
    expect((await author.post('/asset-folders', { name: 'a/b' })).status).toBe(400);
    expect((await author.post('/asset-folders', { name: ' ' })).status).toBe(400);
  });

  it('files assets into folders, moves them and filters the list by folder', async () => {
    const { author } = await setup();
    const logos = (await author.post('/asset-folders', { name: 'Logos' })).body;
    const photos = (await author.post('/asset-folders', { name: 'Photos' })).body;
    const mark = (await author.upload('mark.png', `/assets?folder=${logos.id}`)).body;
    expect(mark.folderId).toBe(logos.id);
    const beach = (await author.upload('beach.png')).body;
    expect(beach.folderId).toBeNull();
    const pier = (await author.upload('pier.png')).body;

    const moved = await author.post('/assets/move', { assetIds: [beach.id, pier.id], folderId: photos.id }).expect(200);
    expect(moved.body).toEqual({ moved: 2 });
    expect(names(await author.get(`/assets?folder=${photos.id}`))).toEqual(['pier.png', 'beach.png']);
    expect(names(await author.get(`/assets?folder=${logos.id}`))).toEqual(['mark.png']);
    expect(names(await author.get('/assets?folder=none'))).toEqual([]);

    await author.post('/assets/move', { assetIds: [pier.id], folderId: null }).expect(200);
    expect(names(await author.get('/assets?folder=none'))).toEqual(['pier.png']);
    expect((await author.get(`/assets/${pier.id}`)).body.folderId).toBeNull();

    const audit = await collections().auditLog.find({ action: 'asset.moved' }).sort({ _id: 1 }).toArray();
    expect(audit.map(a => a.details)).toEqual([
      { filename: 'beach.png', from: null, to: 'Photos' },
      { filename: 'pier.png', from: null, to: 'Photos' },
      { filename: 'pier.png', from: 'Photos', to: null },
    ]);
  });

  it('only deletes empty folders', async () => {
    const { author } = await setup();
    const logos = (await author.post('/asset-folders', { name: 'Logos' })).body;
    const mark = (await author.upload('mark.png', `/assets?folder=${logos.id}`)).body;
    const refused = await author.del(`/asset-folders/${logos.id}`);
    expect(refused.status).toBe(409);
    expect(refused.body.details).toEqual({ code: 'folder_not_empty', assets: 1 });
    await author.post('/assets/move', { assetIds: [mark.id], folderId: null }).expect(200);
    await author.del(`/asset-folders/${logos.id}`).expect(204);
    expect((await author.get('/asset-folders')).body.items).toEqual([]);
    const audit = await collections().auditLog.findOne({ action: 'asset_folder.deleted' });
    expect(audit?.details).toEqual({ name: 'Logos' });
  });

  it('a deleted file no longer counts towards its folder', async () => {
    const { author } = await setup();
    const logos = (await author.post('/asset-folders', { name: 'Logos' })).body;
    const mark = (await author.upload('mark.png', `/assets?folder=${logos.id}`)).body;
    await author.del(`/assets/${mark.id}`).expect(204);
    await author.del(`/asset-folders/${logos.id}`).expect(204);
  });

  it('needs the upload permission to change folders', async () => {
    const { author, subscriber } = await setup();
    const logos = (await author.post('/asset-folders', { name: 'Logos' })).body;
    const mark = (await author.upload('mark.png')).body;
    expect((await subscriber.post('/asset-folders', { name: 'Mine' })).status).toBe(403);
    expect((await subscriber.patch(`/asset-folders/${logos.id}`, { name: 'Mine' })).status).toBe(403);
    expect((await subscriber.del(`/asset-folders/${logos.id}`)).status).toBe(403);
    expect((await subscriber.post('/assets/move', { assetIds: [mark.id], folderId: logos.id })).status).toBe(403);
  });

  it('keeps folders to their project', async () => {
    const { author, elsewhere } = await setup();
    const logos = (await author.post('/asset-folders', { name: 'Logos' })).body;
    const mark = (await author.upload('mark.png')).body;
    expect((await elsewhere.patch(`/asset-folders/${logos.id}`, { name: 'X' })).status).toBe(404);
    expect((await elsewhere.upload('x.png', `/assets?folder=${logos.id}`)).status).toBe(400);
    const other = (await elsewhere.post('/asset-folders', { name: 'Other' })).body;
    // Another project's folder, or another project's file, isn't found here.
    expect((await author.post('/assets/move', { assetIds: [mark.id], folderId: other.id })).status).toBe(400);
    expect((await elsewhere.post('/assets/move', { assetIds: [mark.id], folderId: other.id })).status).toBe(404);
  });

  it('limits how many folders a project has', async () => {
    const { author, project } = await setup();
    const now = new Date();
    await collections().assetFolders.insertMany(Array.from({ length: 200 }, (_, i) => ({
      projectId: project._id, name: `F${i}`, nameKey: `f${i}`, createdBy: project._id, createdAt: now, updatedAt: now, version: 1,
    })) as never);
    const res = await author.post('/asset-folders', { name: 'One more' });
    expect(res.status).toBe(400);
    expect(res.body.details).toMatchObject({ code: 'too_many_folders' });
  });
});
