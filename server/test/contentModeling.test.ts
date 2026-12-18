import { describe, expect, it } from 'vitest';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

async function setup() {
  const owner = await createUser({ name: 'Olive Owner' });
  const team = await createTeam([[owner, 'team_owner']]);
  const project = await createProject(team._id, [[owner, 'owner']]);
  const cookie = await cookieFor(owner);
  const base = `/api/projects/${project._id.toHexString()}`;
  return { owner, team, project, cookie, base };
}

describe('Content modeling essentials: singletons, defaults, auto-slugs, and date-time', () => {
  it('enforces singleton content types on create, update, trash restore, REST delivery, and GraphQL', async () => {
    const { cookie, base } = await setup();

    // Create a singleton content type
    const ctRes = await api().post(`${base}/content-types`).set('Cookie', cookie).send({
      title: 'Site Settings',
      singleton: true,
      schema: [
        { uid: 'title', displayName: 'Site Name', type: 'text', required: true },
        { uid: 'tagline', displayName: 'Tagline', type: 'text', defaultValue: 'Built with OpenCMS' },
      ],
    });
    expect(ctRes.status).toBe(201);
    expect(ctRes.body.singleton).toBe(true);

    // List content types shows singleton flag
    const listRes = await api().get(`${base}/content-types`).set('Cookie', cookie);
    expect(listRes.status).toBe(200);
    expect(listRes.body[0].singleton).toBe(true);

    // Create first entry -> succeeds with defaultValue applied
    const e1 = await api().post(`${base}/entries`).set('Cookie', cookie).send({
      contentType: 'site_settings',
      fields: { title: 'Acme Corp' },
    });
    expect(e1.status).toBe(201);
    expect(e1.body.fields.tagline).toBe('Built with OpenCMS');
    expect(e1.body.contentType.singleton).toBe(true);

    // Creating a second entry is refused with 409 singleton_exists
    const e2 = await api().post(`${base}/entries`).set('Cookie', cookie).send({
      contentType: 'site_settings',
      fields: { title: 'Second Settings' },
    });
    expect(e2.status).toBe(409);
    expect(e2.body.details.code).toBe('singleton_exists');
    expect(e2.body.details.entryId).toBe(e1.body.id);

    // Publish the singleton entry and test REST + GraphQL delivery
    await api().post(`${base}/entries/${e1.body.id}/publish`).set('Cookie', cookie).send({ environments: ['production'], version: 1 }).expect(200);
    const tokenRes = await api().post(`${base}/tokens`).set('Cookie', cookie).send({ name: 'Web', environment: 'production' }).expect(201);
    const token = tokenRes.body.token as string;

    const restSingleton = await api().get('/v1/delivery/content-types/site_settings/singleton').set('Authorization', `Bearer ${token}`);
    expect(restSingleton.status).toBe(200);
    expect(restSingleton.body.entry.id).toBe(e1.body.id);
    expect(restSingleton.body.entry.fields.tagline).toBe('Built with OpenCMS');

    // GraphQL singleton query without id
    const gqlRes = await api().post('/v1/delivery/graphql').set('Authorization', `Bearer ${token}`).send({
      query: '{ siteSettings { id title fields { title tagline } } }',
    });
    expect(gqlRes.status).toBe(200);
    expect(gqlRes.body.errors).toBeUndefined();
    expect(gqlRes.body.data.siteSettings.id).toBe(e1.body.id);
    expect(gqlRes.body.data.siteSettings.fields.tagline).toBe('Built with OpenCMS');

    // Trash entry -> can create a replacement, then cannot restore the old one while replacement is live
    await api().delete(`${base}/entries/${e1.body.id}`).set('Cookie', cookie).expect(204);
    const e3 = await api().post(`${base}/entries`).set('Cookie', cookie).send({
      contentType: 'site_settings',
      fields: { title: 'Replacement Settings' },
    });
    expect(e3.status).toBe(201);

    const restoreConflict = await api().post(`${base}/entries/${e1.body.id}/restore`).set('Cookie', cookie);
    expect(restoreConflict.status).toBe(409);
    expect(restoreConflict.body.details.code).toBe('singleton_exists');

    // Trash replacement -> now restoring e1 succeeds
    await api().delete(`${base}/entries/${e3.body.id}`).set('Cookie', cookie).expect(204);
    const restoreOk = await api().post(`${base}/entries/${e1.body.id}/restore`).set('Cookie', cookie);
    expect(restoreOk.status).toBe(200);
  });

  it('refuses enabling singleton on a content type that already has multiple live entries', async () => {
    const { cookie, base } = await setup();

    const ct = await api().post(`${base}/content-types`).set('Cookie', cookie).send({ title: 'Page' }).expect(201);
    await api().post(`${base}/entries`).set('Cookie', cookie).send({ contentType: 'page', fields: { title: 'One' } }).expect(201);
    await api().post(`${base}/entries`).set('Cookie', cookie).send({ contentType: 'page', fields: { title: 'Two' } }).expect(201);

    const updateRes = await api().put(`${base}/content-types/page`).set('Cookie', cookie).send({
      title: 'Page',
      description: '',
      titleField: 'title',
      schema: ct.body.schema,
      version: ct.body.version,
      singleton: true,
    });
    expect(updateRes.status).toBe(409);
    expect(updateRes.body.details.code).toBe('singleton_has_multiple_entries');
  });

  it('auto-generates slugs on create, respects explicit slugs, and works with unique', async () => {
    const { cookie, base } = await setup();

    await api().post(`${base}/content-types`).set('Cookie', cookie).send({
      title: 'Article',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'slug', displayName: 'Slug', type: 'text', unique: true, options: { format: 'slug', slugSource: 'title' } },
      ],
    }).expect(201);

    const e1 = await api().post(`${base}/entries`).set('Cookie', cookie).send({
      contentType: 'article',
      fields: { title: 'Café & Guide 2026!' },
    });
    expect(e1.status).toBe(201);
    expect(e1.body.fields.slug).toBe('cafe-guide-2026');

    // Second entry with same title collides on the unique auto-generated slug
    const dup = await api().post(`${base}/entries`).set('Cookie', cookie).send({
      contentType: 'article',
      fields: { title: 'Café & Guide 2026!' },
    });
    expect(dup.status).toBe(400);
    expect(dup.body.details.errors.slug).toContain('Already used by');

    // Explicit slug is preserved
    const e2 = await api().post(`${base}/entries`).set('Cookie', cookie).send({
      contentType: 'article',
      fields: { title: 'Café & Guide 2026!', slug: 'cafe-guide-v2' },
    });
    expect(e2.status).toBe(201);
    expect(e2.body.fields.slug).toBe('cafe-guide-v2');
  });

  it('normalizes and queries date-time fields chronologically in delivery API', async () => {
    const { cookie, base } = await setup();

    await api().post(`${base}/content-types`).set('Cookie', cookie).send({
      title: 'Event',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'starts_at', displayName: 'Starts at', type: 'date', options: { includeTime: true } },
      ],
    }).expect(201);

    const morning = await api().post(`${base}/entries`).set('Cookie', cookie).send({
      contentType: 'event',
      fields: { title: 'Morning', starts_at: '2026-06-15T10:00:00+02:00' },   // 08:00:00Z
    }).expect(201);
    expect(morning.body.fields.starts_at).toBe('2026-06-15T08:00:00Z');

    const afternoon = await api().post(`${base}/entries`).set('Cookie', cookie).send({
      contentType: 'event',
      fields: { title: 'Afternoon', starts_at: '2026-06-15T15:30:00Z' },
    }).expect(201);

    await api().post(`${base}/entries/${morning.body.id}/publish`).set('Cookie', cookie).send({ environments: ['production'], version: 1 }).expect(200);
    await api().post(`${base}/entries/${afternoon.body.id}/publish`).set('Cookie', cookie).send({ environments: ['production'], version: 1 }).expect(200);
    const tokenRes = await api().post(`${base}/tokens`).set('Cookie', cookie).send({ name: 'Web', environment: 'production' }).expect(201);
    const token = tokenRes.body.token as string;

    const queryRes = await api()
      .get(`/v1/delivery/content-types/event/entries?where=${encodeURIComponent(JSON.stringify({ starts_at: { $gt: '2026-06-15T12:00:00Z' } }))}&order=starts_at`)
      .set('Authorization', `Bearer ${token}`);
    expect(queryRes.status).toBe(200);
    expect(queryRes.body.entries.map((e: { title: string }) => e.title)).toEqual(['Afternoon']);
  });
});
