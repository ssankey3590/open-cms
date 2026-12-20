import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { runDueJobs } from '../src/services/jobs';
import { memoryStore, setStore } from '../src/services/storage';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

beforeEach(() => setStore(memoryStore()));
afterEach(() => { setStore(null); });

// 400x200 PNG whose left half (0..199) is pure red and right half (200..399) is pure blue.
async function splitColorPng(): Promise<Buffer> {
  const width = 400;
  const height = 200;
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3;
      if (x < width / 2) {
        raw[idx] = 240; raw[idx + 1] = 10; raw[idx + 2] = 10;
      } else {
        raw[idx] = 10; raw[idx + 1] = 10; raw[idx + 2] = 240;
      }
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

const avifImg = (width = 64, height = 48) =>
  sharp({ create: { width, height, channels: 3, background: '#226688' } }).avif().toBuffer();

// Minimal valid magic-byte buffers for video & audio formats.
const MP4_BYTES = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypisom\x00\x00\x02\x00isommp41', 'ascii')]);
const WEBM_BYTES = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01]);
const MP3_BYTES = Buffer.concat([Buffer.from('ID3', 'ascii'), Buffer.from([0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])]);
const OGG_BYTES = Buffer.concat([Buffer.from('OggS', 'ascii'), Buffer.alloc(16)]);
const WAV_BYTES = Buffer.concat([Buffer.from('RIFF', 'ascii'), Buffer.from([0x24, 0x00, 0x00, 0x00]), Buffer.from('WAVEfmt ', 'ascii'), Buffer.alloc(16)]);

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'hero', displayName: 'Hero', type: 'asset', options: { kind: 'image' } },
];

async function setup() {
  const users = { owner: await createUser(), author: await createUser(), editor: await createUser(), subscriber: await createUser() };
  const team = await createTeam();
  const project = await createProject(team._id, [
    [users.owner, 'owner'],
    [users.author, 'author'],
    [users.editor, 'editor'],
    [users.subscriber, 'subscriber'],
  ]);
  const base = `/api/projects/${project._id}`;
  const as = async (u: { _id: unknown }) => {
    const cookie = await cookieFor(u as never);
    return {
      get: (p: string) => api().get(base + p).set('Cookie', cookie),
      post: (p: string, b: object = {}) => api().post(base + p).set('Cookie', cookie).send(b),
      patch: (p: string, b: object) => api().patch(base + p).set('Cookie', cookie).send(b),
      del: (p: string) => api().delete(base + p).set('Cookie', cookie),
      upload: (data: Buffer, filename: string, type: string, path = '/assets') =>
        api().post(base + path).set('Cookie', cookie).set('Content-Type', type).set('X-Filename', encodeURIComponent(filename)).send(data),
    };
  };
  const owner = await as(users.owner);
  await owner.post('/content-types', { title: 'Article', schema }).expect(201);
  return { owner, author: await as(users.author), editor: await as(users.editor), subscriber: await as(users.subscriber), project };
}

function getBinary(req: ReturnType<ReturnType<typeof api>['get']>) {
  return req.buffer(true).parse((r, cb) => {
    const chunks: Buffer[] = [];
    r.on('data', (c: Buffer) => chunks.push(c));
    r.on('end', () => cb(null, Buffer.concat(chunks)));
  });
}

describe('AVIF, video, and audio uploads', () => {
  it('accepts valid AVIF, MP4, WebM, MP3, OGG, and WAV files and refuses disguised bytes', async () => {
    const { author } = await setup();

    const avif = await author.upload(await avifImg(), 'hero.avif', 'image/avif');
    expect(avif.status).toBe(201);
    expect(avif.body).toMatchObject({ kind: 'image', contentType: 'image/avif', width: 64, height: 48 });

    const mp4 = await author.upload(MP4_BYTES, 'promo.mp4', 'video/mp4');
    expect(mp4.status).toBe(201);
    expect(mp4.body).toMatchObject({ kind: 'video', contentType: 'video/mp4' });

    const webm = await author.upload(WEBM_BYTES, 'demo.webm', 'video/webm');
    expect(webm.status).toBe(201);
    expect(webm.body).toMatchObject({ kind: 'video', contentType: 'video/webm' });

    const mp3 = await author.upload(MP3_BYTES, 'episode.mp3', 'audio/mpeg');
    expect(mp3.status).toBe(201);
    expect(mp3.body).toMatchObject({ kind: 'audio', contentType: 'audio/mpeg' });

    const ogg = await author.upload(OGG_BYTES, 'clip.ogg', 'audio/ogg');
    expect(ogg.status).toBe(201);
    expect(ogg.body).toMatchObject({ kind: 'audio', contentType: 'audio/ogg' });

    const wav = await author.upload(WAV_BYTES, 'fx.wav', 'audio/wav');
    expect(wav.status).toBe(201);
    expect(wav.body).toMatchObject({ kind: 'audio', contentType: 'audio/wav' });

    // Magic-byte verification rejects spoofed files
    expect((await author.upload(Buffer.from('not mp4'), 'fake.mp4', 'video/mp4')).status).toBe(400);
    expect((await author.upload(Buffer.from('not webm'), 'fake.webm', 'video/webm')).status).toBe(400);
    expect((await author.upload(Buffer.from('not mp3'), 'fake.mp3', 'audio/mpeg')).status).toBe(400);
    expect((await author.upload(Buffer.from('not ogg'), 'fake.ogg', 'audio/ogg')).status).toBe(400);
    expect((await author.upload(Buffer.from('not wav'), 'fake.wav', 'audio/wav')).status).toBe(400);
    expect((await author.upload(Buffer.from('not avif'), 'fake.avif', 'image/avif')).status).toBe(400);

    // Filter by video / audio kind
    expect((await author.get('/assets?kind=video')).body.total).toBe(2);
    expect((await author.get('/assets?kind=audio')).body.total).toBe(3);

    // Supports format=avif in image transform
    const resized = await getBinary(author.get(`/assets/${avif.body.id}/file?w=32&format=avif`));
    expect(resized.status).toBe(200);
    expect(resized.headers['content-type']).toBe('image/avif');
  });
});

describe('Focal-point cropping and metadata', () => {
  it('crops fit=cover around focalPoint, clears cache on update, and supports ?fp= override', async () => {
    const { author, owner } = await setup();
    const img = (await author.upload(await splitColorPng(), 'split.png', 'image/png')).body;

    // Set focal point on left (red) side + tags/copyright/credit
    const patched = await author.patch(`/assets/${img.id}`, {
      title: 'Split Banner',
      alt: 'Red and blue',
      focalPoint: { x: 0.1, y: 0.5 },
      tags: ['Hero', 'Campaign 2026', 'hero'],
      copyright: '© 2026 OpenCMS',
      credit: 'Photo by Ada',
    });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({
      focalPoint: { x: 0.1, y: 0.5 },
      tags: ['hero', 'campaign 2026'],
      copyright: '© 2026 OpenCMS',
      credit: 'Photo by Ada',
    });

    // Filter by tag
    expect((await author.get('/assets?tag=hero')).body.total).toBe(1);
    expect((await author.get('/assets?tag=missing')).body.total).toBe(0);

    // Cover crop with focal point at x=0.1 -> predominantly red
    const leftCrop = await getBinary(author.get(`/assets/${img.id}/file?w=100&h=100&fit=cover&format=png`));
    expect(leftCrop.status).toBe(200);
    const leftStats = await sharp(leftCrop.body as Buffer).stats();
    expect(leftStats.channels[0]!.mean).toBeGreaterThan(200); // red channel high
    expect(leftStats.channels[2]!.mean).toBeLessThan(50);     // blue channel low

    // Move focal point to right (blue) side -> cached variants cleared & crop becomes blue
    await author.patch(`/assets/${img.id}`, { focalPoint: { x: 0.9, y: 0.5 } }).expect(200);
    expect((await collections().assets.findOne({}))!.variants).toEqual([]);

    const rightCrop = await getBinary(author.get(`/assets/${img.id}/file?w=100&h=100&fit=cover&format=png`));
    expect(rightCrop.status).toBe(200);
    const rightStats = await sharp(rightCrop.body as Buffer).stats();
    expect(rightStats.channels[2]!.mean).toBeGreaterThan(200); // blue channel high
    expect(rightStats.channels[0]!.mean).toBeLessThan(50);     // red channel low

    // Explicit ?fp=0.1,0.5 query override -> red again
    const overrideCrop = await getBinary(author.get(`/assets/${img.id}/file?w=100&h=100&fit=cover&format=png&fp=0.1,0.5`));
    expect(overrideCrop.status).toBe(200);
    const overrideStats = await sharp(overrideCrop.body as Buffer).stats();
    expect(overrideStats.channels[0]!.mean).toBeGreaterThan(200);

    // Delivery API & GraphQL include tags, copyright, credit, focalPoint
    const entry = (await owner.post('/entries', { contentType: 'article', fields: { title: 'Post', hero: img.id } })).body;
    await owner.post(`/entries/${entry.id}/publish`, { environments: ['production'], version: 1 }).expect(200);
    const token = (await owner.post('/tokens', { name: 'Site', environment: 'production' })).body.token as string;

    const deliv = await api().get(`/v1/delivery/assets/${img.id}`).set('Authorization', `Bearer ${token}`);
    expect(deliv.status).toBe(200);
    expect(deliv.body.asset).toMatchObject({
      tags: ['hero', 'campaign 2026'],
      copyright: '© 2026 OpenCMS',
      credit: 'Photo by Ada',
      focalPoint: { x: 0.9, y: 0.5 },
    });

    const gql = await api().post('/v1/delivery/graphql').set('Authorization', `Bearer ${token}`).send({
      query: `{ asset(id: "${img.id}") { id tags copyright credit focalPoint { x y } url(w: 100, h: 100, fit: cover, format: avif) } }`,
    });
    expect(gql.status).toBe(200);
    expect(gql.body.data.asset).toMatchObject({
      tags: ['hero', 'campaign 2026'],
      copyright: '© 2026 OpenCMS',
      credit: 'Photo by Ada',
      focalPoint: { x: 0.9, y: 0.5 },
    });
  });
});

describe('Nested asset folders', () => {
  it('supports nested folders up to depth 5, prevents cycles, and blocks deleting non-empty parent folders', async () => {
    const { author } = await setup();
    const brand = (await author.post('/asset-folders', { name: 'Brand' }).expect(201)).body;
    expect(brand.parentId).toBeNull();

    const logos = (await author.post('/asset-folders', { name: 'Logos', parentId: brand.id }).expect(201)).body;
    expect(logos.parentId).toBe(brand.id);

    // Same name under a different parent is allowed
    const otherRoot = (await author.post('/asset-folders', { name: 'Archive' }).expect(201)).body;
    await author.post('/asset-folders', { name: 'Logos', parentId: otherRoot.id }).expect(201);

    // Duplicate sibling name under same parent is refused
    expect((await author.post('/asset-folders', { name: 'LOGOS', parentId: brand.id })).status).toBe(409);

    // Deleting a folder with child folders is refused
    const delParent = await author.del(`/asset-folders/${brand.id}`);
    expect(delParent.status).toBe(409);
    expect(delParent.body.details.code).toBe('folder_not_empty');

    // Cycle prevention: self-parent and descendant-parent are refused
    expect((await author.patch(`/asset-folders/${brand.id}`, { parentId: brand.id })).status).toBe(400);
    expect((await author.patch(`/asset-folders/${brand.id}`, { parentId: logos.id })).status).toBe(400);

    // Max depth 5: Brand(1) -> Logos(2) -> L3(3) -> L4(4) -> L5(5) -> L6(6 rejected)
    const l3 = (await author.post('/asset-folders', { name: 'L3', parentId: logos.id }).expect(201)).body;
    const l4 = (await author.post('/asset-folders', { name: 'L4', parentId: l3.id }).expect(201)).body;
    const l5 = (await author.post('/asset-folders', { name: 'L5', parentId: l4.id }).expect(201)).body;
    expect((await author.post('/asset-folders', { name: 'L6', parentId: l5.id })).status).toBe(400);
  });
});

describe('Asset Trash', () => {
  it('soft-deletes, lists trash, restores, deletes forever, empties trash, and auto-purges', async () => {
    const { author, editor } = await setup();
    const folder = (await author.post('/asset-folders', { name: 'Temp' }).expect(201)).body;
    const a1 = (await author.upload(MP4_BYTES, 'clip1.mp4', 'video/mp4', `/assets?folder=${folder.id}`).expect(201)).body;
    const a2 = (await author.upload(MP3_BYTES, 'track.mp3', 'audio/mpeg').expect(201)).body;
    const a3 = (await author.upload(WAV_BYTES, 'sound.wav', 'audio/wav').expect(201)).body;

    // Soft-delete a1: disappears from live list, folder count drops to 0, public URL 404s
    await author.del(`/assets/${a1.id}`).expect(204);
    expect((await author.get('/assets')).body.total).toBe(2);
    expect((await author.get(`/assets/${a1.id}`)).status).toBe(404);
    expect((await api().get(a1.publicUrl)).status).toBe(404);

    // Appears in trash
    const trash = (await author.get('/assets/trash').expect(200)).body;
    expect(trash.total).toBe(1);
    expect(trash.items[0]).toMatchObject({ id: a1.id, filename: 'clip1.mp4', canRestore: true, canDeleteForever: false });

    // Deleting the now-empty folder succeeds, and restoring a1 clears its stale folderId
    await author.del(`/asset-folders/${folder.id}`).expect(204);
    const restored = (await author.post(`/assets/${a1.id}/restore`).expect(200)).body;
    expect(restored.folderId).toBeNull();
    expect((await author.get('/assets')).body.total).toBe(3);

    // Delete forever requires assets.delete.any (author lacks it, editor has it)
    await author.del(`/assets/${a2.id}`).expect(204);
    expect((await author.del(`/assets/trash/${a2.id}`)).status).toBe(403);
    await editor.del(`/assets/trash/${a2.id}`).expect(204);
    expect((await editor.get('/assets/trash')).body.total).toBe(0);

    // Empty trash
    await author.del(`/assets/${a1.id}`).expect(204);
    const emptied = (await editor.del('/assets/trash').expect(200)).body;
    expect(emptied.deleted).toBe(1);
    expect((await editor.get('/assets/trash')).body.total).toBe(0);

    // Auto-purge job when retention period passes
    await author.del(`/assets/${a3.id}`).expect(204);
    const past = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    await collections().assets.updateOne({ filename: 'sound.wav' }, { $set: { deletedAt: past } });
    await collections().jobs.updateMany({ type: 'asset_purge', status: 'queued' }, { $set: { runAt: new Date(Date.now() - 1000) } });
    await runDueJobs();
    expect((await editor.get('/assets/trash')).body.total).toBe(0);
  });
});
