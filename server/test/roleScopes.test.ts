import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, type FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const schema: FieldDef[] = [{ uid: 'title', displayName: 'Title', type: 'text', required: true }];
const AUTHOR = [...DEFAULT_ROLE_PERMISSIONS.author];

// An owner and an author, with two content types: Press release and Blog post.
async function setup() {
  const owner = await createUser();
  const author = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner'], [author, 'author']]);
  const base = `/api/projects/${project._id}`;
  const as = async (u: { _id: unknown }) => {
    const cookie = await cookieFor(u as never);
    return {
      get: (p: string) => api().get(base + p).set('Cookie', cookie),
      post: (p: string, b: object = {}) => api().post(base + p).set('Cookie', cookie).send(b),
      put: (p: string, b: object) => api().put(base + p).set('Cookie', cookie).send(b),
      del: (p: string) => api().delete(base + p).set('Cookie', cookie),
    };
  };
  const o = await as(owner);
  await o.post('/content-types', { title: 'Press release', schema }).expect(201);
  await o.post('/content-types', { title: 'Blog post', schema }).expect(201);
  const restrict = async (contentTypes: string[] | null) => {
    const { permissionsVersion } = (await o.get('/roles')).body;
    return o.put('/roles/author', { permissions: AUTHOR, contentTypes, permissionsVersion });
  };
  return { owner: o, author: await as(author), restrict };
}

describe('restricting a role to content types', () => {
  it('is stored with the role and shown to its members', async () => {
    const { author, restrict } = await setup();
    const res = await restrict(['press_release']);
    expect(res.status).toBe(200);
    expect(res.body.roles.find((r: { role: string }) => r.role === 'author')).toMatchObject({ effective: expect.arrayContaining(AUTHOR), contentTypes: ['press_release'] });
    expect((await collections().projects.findOne({}))!.roleOverrides).toEqual({ author: { grant: [], revoke: [], contentTypes: ['press_release'] } });
    expect((await author.get('/me')).body.contentTypes).toEqual(['press_release']);

    // Back to all content types (and the defaults): the override goes away.
    await restrict(null);
    expect((await collections().projects.findOne({}))!.roleOverrides).toEqual({});
  });

  it('checks the content types, and keeps the restriction when only permissions change', async () => {
    const { owner, restrict } = await setup();
    expect((await restrict(['nope'])).body.error).toBe('Unknown content type: nope');
    // No content types: the role's entries are read only everywhere.
    expect((await restrict([])).status).toBe(200);
    expect((await collections().projects.findOne({}))!.roleOverrides.author).toEqual({ grant: [], revoke: [], contentTypes: [] });
    await restrict(['press_release']).then(r => expect(r.status).toBe(200));

    const { permissionsVersion } = (await owner.get('/roles')).body;
    await owner.put('/roles/author', { permissions: AUTHOR.filter(p => p !== 'assets.upload'), permissionsVersion }).expect(200);
    expect((await collections().projects.findOne({}))!.roleOverrides.author).toEqual({ grant: [], revoke: ['assets.upload'], contentTypes: ['press_release'] });
    expect((await owner.put('/roles/owner', { permissions: [], contentTypes: ['press_release'], permissionsVersion: permissionsVersion + 1 })).status).toBe(400);
  });

  it('leaves entries of other content types read only', async () => {
    const { owner, author, restrict } = await setup();
    const blog = (await author.post('/entries', { contentType: 'blog_post', fields: { title: 'Mine' } })).body;
    await restrict(['press_release']);

    // Creating
    const refused = await author.post('/entries', { contentType: 'blog_post', fields: { title: 'x' } });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe('Your role can’t create Blog post entries');
    const press = (await author.post('/entries', { contentType: 'press_release', fields: { title: 'News' } })).body;
    expect(press.actions).toMatchObject({ canEdit: true, canDelete: true, canPublish: true, transitions: [{ to: 'in_review' }] });

    // Their own blog post: readable and exportable, nothing else.
    const read = await author.get(`/entries/${blog.id}`);
    expect(read.status).toBe(200);
    expect(read.body.actions).toMatchObject({ canEdit: false, canDelete: false, canPublish: false, canUnpublish: false, canExport: true, transitions: [] });
    expect((await author.put(`/entries/${blog.id}`, { fields: { title: 'Changed' }, version: 1 })).status).toBe(403);
    expect((await author.del(`/entries/${blog.id}`)).status).toBe(403);
    expect((await author.post(`/entries/${blog.id}/workflow`, { to: 'in_review', version: 1 })).status).toBe(403);
    expect((await author.post(`/entries/${blog.id}/publish`, { environments: ['production'], version: 1 })).status).toBe(403);
    expect((await author.post(`/entries/${blog.id}/exports`, { format: 'pdf' })).status).toBe(202);
    expect((await author.get('/entries')).body.items.map((e: { title: string; canEdit: boolean }) => [e.title, e.canEdit])).toEqual(
      expect.arrayContaining([['News', true], ['Mine', false]]),
    );

    // Owners are never restricted.
    expect((await owner.put(`/entries/${blog.id}`, { fields: { title: 'Changed' }, version: 1 })).status).toBe(200);
  });

  it('drops a deleted content type, so a new one with its uid isn\'t included', async () => {
    const { owner, author, restrict } = await setup();
    await restrict(['press_release', 'blog_post']);
    await owner.del('/content-types/blog_post').expect(204);
    expect((await author.get('/me')).body.contentTypes).toEqual(['press_release']);
    await owner.post('/content-types', { title: 'Blog post', schema }).expect(201);
    expect((await author.post('/entries', { contentType: 'blog_post', fields: { title: 'x' } })).status).toBe(403);
  });

  it('is audited', async () => {
    const { owner, restrict } = await setup();
    await restrict(['press_release']);
    const entry = (await owner.get('/audit')).body.find((e: { action: string }) => e.action === 'role.permissions_changed');
    expect(entry.details).toEqual({ granted: [], revoked: [], resetToDefaults: false, contentTypes: ['press_release'] });
  });
});