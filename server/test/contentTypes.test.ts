import { describe, expect, it } from 'vitest';
import type { FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const title: FieldDef = { uid: 'title', displayName: 'Title', type: 'text', required: true };

async function setup() {
  const admin = await createUser();
  const author = await createUser();
  const teamAdmin = await createUser();
  const team = await createTeam([[teamAdmin, 'team_admin']]);
  const project = await createProject(team._id, [[admin, 'admin'], [author, 'author']]);
  const base = `/api/projects/${project._id}`;
  const as = async (user: { _id: unknown }) => {
    const cookie = await cookieFor(user as never);
    return {
      get: (path: string) => api().get(base + path).set('Cookie', cookie),
      post: (path: string, body: object) => api().post(base + path).set('Cookie', cookie).send(body),
      put: (path: string, body: object) => api().put(base + path).set('Cookie', cookie).send(body),
      del: (path: string) => api().delete(base + path).set('Cookie', cookie),
    };
  };
  return { admin: await as(admin), author: await as(author), teamAdmin: await as(teamAdmin), project };
}

describe('content types', () => {
  it('creates one with a default title field and a first version snapshot', async () => {
    const { admin } = await setup();
    const res = await admin.post('/content-types', { title: 'Blog Post' });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ uid: 'blog_post', titleField: 'title', version: 1, schema: [title] });

    const versions = await admin.get('/content-types/blog_post/versions');
    expect(versions.body).toEqual([expect.objectContaining({ version: 1, reason: 'created' })]);
  });

  it('requires content_types.manage to create or edit, but lets authors read', async () => {
    const { admin, author, teamAdmin } = await setup();
    await admin.post('/content-types', { title: 'Page' });

    expect((await author.post('/content-types', { title: 'Nope' })).status).toBe(403);
    expect((await author.get('/content-types')).body).toHaveLength(1);
    // Team admins have full project admin access across their team's projects.
    expect((await teamAdmin.get('/content-types')).body).toHaveLength(1);
    expect((await teamAdmin.post('/content-types', { title: 'Team Admin Type' })).status).toBe(201);
  });

  it('returns builder-friendly issues for an invalid schema', async () => {
    const { admin } = await setup();
    const res = await admin.post('/content-types', {
      title: 'Bad',
      schema: [title, { uid: 'title', displayName: 'Dup', type: 'text' }],
    });
    expect(res.status).toBe(400);
    expect(res.body.details).toEqual({ code: 'invalid_schema', issues: [expect.objectContaining({ path: [1, 'uid'] })] });
  });

  it('rejects a title field that is not a required text field', async () => {
    const { admin } = await setup();
    const res = await admin.post('/content-types', {
      title: 'Bad', titleField: 'count', schema: [{ uid: 'count', displayName: 'Count', type: 'number' }],
    });
    expect(res.status).toBe(400);
  });

  it('rejects duplicate uids in the same project but allows them across projects', async () => {
    const { admin, project } = await setup();
    await admin.post('/content-types', { title: 'Page' });
    expect((await admin.post('/content-types', { title: 'Page' })).status).toBe(409);

    const owner = await createUser();
    const other = await createProject(project.teamId, [[owner, 'owner']]);
    const res = await api().post(`/api/projects/${other._id}/content-types`).set('Cookie', await cookieFor(owner)).send({ title: 'Page' });
    expect(res.status).toBe(201);
  });

  it('saves safe changes directly and bumps the version', async () => {
    const { admin } = await setup();
    await admin.post('/content-types', { title: 'Page' });

    const res = await admin.put('/content-types/page', {
      title: 'Web page', titleField: 'title', version: 1,
      schema: [title, { uid: 'body', displayName: 'Body', type: 'multiline' }],
    });
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(2);
    expect((await admin.get('/content-types/page/versions')).body.map((v: { version: number }) => v.version)).toEqual([2, 1]);
  });

  it('asks for confirmation before breaking changes', async () => {
    const { admin } = await setup();
    await admin.post('/content-types', { title: 'Page', schema: [title, { uid: 'body', displayName: 'Body', type: 'multiline' }] });

    const update = { title: 'Page', titleField: 'title', version: 1, schema: [title] };
    const refused = await admin.put('/content-types/page', update);
    expect(refused.status).toBe(409);
    expect(refused.body.details).toMatchObject({ code: 'breaking_changes', changes: [expect.objectContaining({ path: 'Body', breaking: true })] });

    const confirmed = await admin.put('/content-types/page', { ...update, acknowledgeBreakingChanges: true });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.schema).toEqual([title]);
  });

  it('rejects a save based on a stale version', async () => {
    const { admin } = await setup();
    await admin.post('/content-types', { title: 'Page' });
    const save = (version: number) => admin.put('/content-types/page', { title: 'Page', titleField: 'title', version, schema: [title] });

    expect((await save(1)).status).toBe(200);
    expect((await save(1)).status).toBe(409);
  });

  it('deletes a content type with its version history and audits it', async () => {
    const { admin, project } = await setup();
    await admin.post('/content-types', { title: 'Page' });
    expect((await admin.del('/content-types/page')).status).toBe(204);
    expect((await admin.get('/content-types/page')).status).toBe(404);
    expect(await collections().contentTypeVersions.countDocuments({ projectId: project._id })).toBe(0);

    const audit = await admin.get('/audit');
    expect(audit.body.map((a: { action: string }) => a.action)).toEqual(['content_type.deleted', 'content_type.created']);
  });

  it('returns 404 for a uid that cannot exist', async () => {
    const { admin } = await setup();
    expect((await admin.get('/content-types/Not%20A%20Uid')).status).toBe(404);
  });
});

describe('global fields', () => {
  const address: FieldDef[] = [
    { uid: 'street', displayName: 'Street', type: 'text' },
    { uid: 'city', displayName: 'City', type: 'text' },
  ];
  const withAddress: FieldDef[] = [title, { uid: 'home', displayName: 'Home', type: 'global_field', globalFieldUid: 'address' }];

  it('can be referenced by content types, which must point at an existing one', async () => {
    const { admin } = await setup();
    expect((await admin.post('/content-types', { title: 'Person', schema: withAddress })).status).toBe(400);

    await admin.post('/global-fields', { title: 'Address', schema: address });
    expect((await admin.post('/content-types', { title: 'Person', schema: withAddress })).status).toBe(201);

    const gf = await admin.get('/global-fields/address');
    expect(gf.body.usedBy).toEqual([{ uid: 'person', title: 'Person' }]);
  });

  it('cannot contain another global field', async () => {
    const { admin } = await setup();
    await admin.post('/global-fields', { title: 'Address', schema: address });
    const res = await admin.post('/global-fields', {
      title: 'Contact', schema: [{ uid: 'a', displayName: 'A', type: 'global_field', globalFieldUid: 'address' }],
    });
    expect(res.status).toBe(400);
  });

  it('bumps the version of every content type using it when it changes', async () => {
    const { admin, project } = await setup();
    await admin.post('/global-fields', { title: 'Address', schema: address });
    await admin.post('/content-types', { title: 'Person', schema: withAddress });

    const added = [...address, { uid: 'zip', displayName: 'ZIP', type: 'text' }];
    const res = await admin.put('/global-fields/address', { title: 'Address', schema: added, version: 1 });
    expect(res.status).toBe(200);

    expect((await admin.get('/content-types/person')).body.version).toBe(2);
    const snapshot = await collections().contentTypeVersions.findOne({ projectId: project._id, contentTypeUid: 'person', version: 2 });
    expect(snapshot).toMatchObject({ reason: 'global_field_updated' });
    expect((snapshot!.resolvedSchema[1] as { fields: FieldDef[] }).fields.map(f => f.uid)).toEqual(['street', 'city', 'zip']);
  });

  it('asks for confirmation before breaking changes and names the affected content types', async () => {
    const { admin } = await setup();
    await admin.post('/global-fields', { title: 'Address', schema: address });
    await admin.post('/content-types', { title: 'Person', schema: withAddress });

    const res = await admin.put('/global-fields/address', { title: 'Address', schema: [address[0]], version: 1 });
    expect(res.status).toBe(409);
    expect(res.body.details).toMatchObject({ code: 'breaking_changes', usedBy: [{ uid: 'person', title: 'Person' }] });
  });

  it('refuses to delete a global field that is in use', async () => {
    const { admin } = await setup();
    await admin.post('/global-fields', { title: 'Address', schema: address });
    await admin.post('/content-types', { title: 'Person', schema: withAddress });

    expect((await admin.del('/global-fields/address')).status).toBe(409);
    await admin.del('/content-types/person');
    expect((await admin.del('/global-fields/address')).status).toBe(204);
  });

  it('requires global_fields.manage to create global fields', async () => {
    const { admin, author } = await setup();
    expect((await author.post('/global-fields', { title: 'Address' })).status).toBe(403);
    expect((await admin.post('/global-fields', { title: 'Address' })).status).toBe(201);
  });
});
describe('form layout', () => {
  it('saves steps, putting fields that are in no step into the last one', async () => {
    const { admin } = await setup();
    const fields: FieldDef[] = [title, { uid: 'body', displayName: 'Body', type: 'multiline' }, { uid: 'notes', displayName: 'Notes', type: 'multiline' }];
    const created = await admin.post('/content-types', {
      title: 'Page', schema: fields, formLayout: { steps: [{ title: 'Basics', fields: ['title'] }, { title: 'More', fields: ['notes'] }] },
    });
    expect(created.status).toBe(201);
    expect(created.body.formLayout.steps).toEqual([{ title: 'Basics', fields: ['title'] }, { title: 'More', fields: ['notes', 'body'] }]);

    // Omitting formLayout on update keeps it, minus fields that were removed.
    const updated = await admin.put('/content-types/page', { title: 'Page', titleField: 'title', schema: fields.slice(0, 2), version: 1, acknowledgeBreakingChanges: true });
    expect(updated.body.formLayout.steps).toEqual([{ title: 'Basics', fields: ['title'] }, { title: 'More', fields: ['body'] }]);
  });

  it('rejects a step without a title', async () => {
    const { admin } = await setup();
    const res = await admin.post('/content-types', { title: 'Page', formLayout: { steps: [{ title: '', fields: ['title'] }] } });
    expect(res.status).toBe(400);
    expect(res.body.details).toEqual({ code: 'invalid_form_layout', issues: [{ step: 0, message: 'Step 1 needs a title' }] });
  });
});
