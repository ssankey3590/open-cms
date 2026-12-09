import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

async function setup() {
  const owner = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner']]);
  const base = `/api/projects/${project._id}`;
  const cookie = await cookieFor(owner);
  const get = (path: string) => api().get(base + path).set('Cookie', cookie);
  const post = (path: string, b: object) => api().post(base + path).set('Cookie', cookie).send(b);
  const put = (path: string, b: object) => api().put(base + path).set('Cookie', cookie).send(b);
  const upload = async (filename: string) => {
    const data = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#1a5276' } }).png().toBuffer();
    const res = await api().post(`${base}/assets`).set('Cookie', cookie).set('Content-Type', 'image/png').set('X-Filename', filename).send(data);
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  await post('/content-types', { title: 'Maker', schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }] }).expect(201);
  await post('/content-types', { title: 'Product', schema: [
    { uid: 'title', displayName: 'Title', type: 'text', required: true },
    { uid: 'maker', displayName: 'Maker', type: 'reference', refTo: ['maker'] },
    { uid: 'photo', displayName: 'Photo', type: 'asset' },
  ] }).expect(201);
  return { get, post, put, upload };
}

describe('comparing versions of an entry', () => {
  it('shows linked entries by title and files by name', async () => {
    const { get, post, put, upload } = await setup();
    const acme = (await post('/entries', { contentType: 'maker', fields: { title: 'Acme' } }).expect(201)).body.id as string;
    const globex = (await post('/entries', { contentType: 'maker', fields: { title: 'Globex' } }).expect(201)).body.id as string;
    const photo = await upload('mug.png');
    const mug = (await post('/entries', { contentType: 'product', fields: { title: 'Mug', maker: acme } }).expect(201)).body.id as string;
    await put(`/entries/${mug}`, { fields: { title: 'Mug', maker: globex, photo }, version: 1 }).expect(200);

    const res = await get(`/entries/${mug}/versions/compare?from=1`).expect(200);
    expect(res.body.to).toMatchObject({ version: 2, current: true });
    expect(res.body.changes).toEqual([
      { path: 'maker', label: 'Maker', kind: 'changed', before: 'Acme', after: 'Globex' },
      { path: 'photo', label: 'Photo', kind: 'added', before: '', after: 'mug.png' },
    ]);
  });

  it('refuses a version number that isn’t one', async () => {
    const { get, post } = await setup();
    const mug = (await post('/entries', { contentType: 'product', fields: { title: 'Mug' } }).expect(201)).body.id as string;
    expect((await get(`/entries/${mug}/versions/compare?from=0`)).status).toBe(400);
    expect((await get(`/entries/${mug}/versions/compare?from=1&to=x`)).status).toBe(400);
    expect((await get(`/entries/${mug}/versions/compare`)).status).toBe(400);
  });
});
