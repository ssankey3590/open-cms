import { describe, expect, it } from 'vitest';
import { forProject } from '../src/db/projectScope';
import { purgeProject } from '../src/services/deletion';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const CATEGORIES = [
  { uid: 'engineering', name: 'Engineering' },
  { uid: 'backend', name: 'Backend', parentUid: 'engineering' },
  { uid: 'apis', name: 'APIs', parentUid: 'backend' },
  { uid: 'design', name: 'Design' },
];

async function setup() {
  const owner = await createUser({ email: 'owner@test.dev', name: 'Owner' });
  const editor = await createUser({ email: 'editor@test.dev', name: 'Editor' });
  const team = await createTeam([[owner, 'team_owner']]);
  const project = await createProject(team._id, [
    [owner, 'owner'],
    [editor, 'editor'],
  ]);
  const ownerCookie = await cookieFor(owner);
  const editorCookie = await cookieFor(editor);
  return { owner, editor, team, project, ownerCookie, editorCookie, base: `/api/projects/${project._id}` };
}

describe('Project taxonomies, taxonomy fields, filtering, delivery & GraphQL', () => {
  it('supports taxonomy CRUD, optimistic locking, permissions, and 409 taxonomy_in_use on delete', async () => {
    const { ownerCookie, editorCookie, base } = await setup();

    // Editor cannot create a taxonomy
    await api().post(`${base}/taxonomies`).set('Cookie', editorCookie).send({ name: 'Categories', terms: CATEGORIES }).expect(403);

    // Owner creates taxonomy
    const created = await api().post(`${base}/taxonomies`).set('Cookie', ownerCookie).send({
      name: 'Categories',
      description: 'Editorial categories',
      terms: CATEGORIES,
    }).expect(201);
    expect(created.body).toMatchObject({ uid: 'categories', name: 'Categories', version: 1, termCount: 4 });

    // Editor can read taxonomies
    const list = await api().get(`${base}/taxonomies`).set('Cookie', editorCookie).expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].uid).toBe('categories');

    // Stale version rejected
    await api().put(`${base}/taxonomies/categories`).set('Cookie', ownerCookie).send({
      name: 'Topics',
      description: '',
      terms: CATEGORIES,
      version: 99,
    }).expect(409);

    // Valid update bumps version
    const updated = await api().put(`${base}/taxonomies/categories`).set('Cookie', ownerCookie).send({
      name: 'Topics',
      description: 'Updated',
      terms: [...CATEGORIES, { uid: 'frontend', name: 'Frontend', parentUid: 'engineering' }],
      version: 1,
    }).expect(200);
    expect(updated.body.version).toBe(2);
    expect(updated.body.terms).toHaveLength(5);

    // Content type referencing taxonomy blocks deletion
    await api().post(`${base}/content-types`).set('Cookie', ownerCookie).send({
      title: 'Article',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'category', displayName: 'Category', type: 'taxonomy', taxonomy: 'categories' },
      ],
    }).expect(201);

    const del = await api().delete(`${base}/taxonomies/categories`).set('Cookie', ownerCookie).expect(409);
    expect(del.body.details?.code).toBe('taxonomy_in_use');
  });

  it('validates taxonomy terms on entry save/publish, filters entries hierarchically, and serves Delivery REST + GraphQL', async () => {
    const { project, ownerCookie, base } = await setup();

    await api().post(`${base}/taxonomies`).set('Cookie', ownerCookie).send({
      name: 'Categories',
      terms: CATEGORIES,
    }).expect(201);

    // Refuses unknown taxonomy on content type save
    await api().post(`${base}/content-types`).set('Cookie', ownerCookie).send({
      title: 'Bad',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'cat', displayName: 'Cat', type: 'taxonomy', taxonomy: 'nope' },
      ],
    }).expect(400);

    await api().post(`${base}/content-types`).set('Cookie', ownerCookie).send({
      title: 'Article',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'category', displayName: 'Category', type: 'taxonomy', taxonomy: 'categories', required: true },
        { uid: 'tags', displayName: 'Tags', type: 'taxonomy', taxonomy: 'categories', multiple: true },
      ],
    }).expect(201);

    // Unknown term rejected on entry create
    await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'article',
      fields: { title: 'Bad', category: 'ghost' },
    }).expect(400);

    // Create two entries: one under apis (child of backend -> engineering), one under design
    const e1 = await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'article',
      fields: { title: 'REST Guide', category: 'apis', tags: ['backend', 'engineering'] },
    }).expect(201);
    expect(e1.body.taxonomies?.categories?.name).toBe('Categories');

    const e2 = await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'article',
      fields: { title: 'UI Patterns', category: 'design', tags: ['design'] },
    }).expect(201);

    // Entries list hierarchical filtering: filtering by parent 'engineering' matches 'apis'
    const filtered = await api().get(`${base}/entries?taxonomy=categories&term=engineering`).set('Cookie', ownerCookie).expect(200);
    expect(filtered.body.items.map((i: { title: string }) => i.title)).toEqual(['REST Guide']);

    // Publish both entries to production
    await api().post(`${base}/entries/${e1.body.id}/publish`).set('Cookie', ownerCookie).send({ environments: ['production'], version: e1.body.version }).expect(200);
    await api().post(`${base}/entries/${e2.body.id}/publish`).set('Cookie', ownerCookie).send({ environments: ['production'], version: e2.body.version }).expect(200);

    // Create delivery token
    const tok = await api().post(`${base}/tokens`).set('Cookie', ownerCookie).send({ name: 'Web', environment: 'production' }).expect(201);
    const bearer = `Bearer ${tok.body.token}`;

    // Delivery REST: list & get taxonomies
    const dTaxList = await api().get('/v1/delivery/taxonomies').set('Authorization', bearer).expect(200);
    expect(dTaxList.body.taxonomies).toHaveLength(1);
    expect(dTaxList.body.taxonomies[0].uid).toBe('categories');

    const dTaxOne = await api().get('/v1/delivery/taxonomies/categories').set('Authorization', bearer).expect(200);
    expect(dTaxOne.body.taxonomy.terms).toHaveLength(4);

    // Delivery REST: hierarchical $under query
    const where = encodeURIComponent(JSON.stringify({ category: { $under: 'engineering' } }));
    const dEntries = await api().get(`/v1/delivery/content-types/article/entries?where=${where}`).set('Authorization', bearer).expect(200);
    expect(dEntries.body.entries.map((e: { title: string }) => e.title)).toEqual(['REST Guide']);

    // GraphQL: taxonomies + hierarchical under filter
    const gql = await api().post('/v1/delivery/graphql').set('Authorization', bearer).send({
      query: `{
        taxonomies { uid name terms { uid name parentUid } }
        articleList(where: { category: { under: "engineering" } }) {
          total
          items { title fields { category tags } }
        }
      }`,
    }).expect(200);
    expect(gql.body.errors).toBeUndefined();
    expect(gql.body.data.taxonomies[0].uid).toBe('categories');
    expect(gql.body.data.articleList.total).toBe(1);
    expect(gql.body.data.articleList.items[0].fields).toEqual({ category: 'apis', tags: ['backend', 'engineering'] });

    // Removing a term keeps existing draft saveable, but blocks publish
    await api().put(`${base}/taxonomies/categories`).set('Cookie', ownerCookie).send({
      name: 'Categories',
      description: '',
      terms: CATEGORIES.filter(t => t.uid !== 'apis'),
      version: 1,
    }).expect(200);

    const draftSave = await api().put(`${base}/entries/${e1.body.id}`).set('Cookie', ownerCookie).send({
      fields: { title: 'REST Guide v2', category: 'apis', tags: ['backend'] },
      version: e1.body.version,
    }).expect(200);

    await api().post(`${base}/entries/${e1.body.id}/publish`).set('Cookie', ownerCookie).send({
      environments: ['production'],
      version: draftSave.body.version,
    }).expect(400);

    // Purge cleans up taxonomies
    await purgeProject(project._id);
    expect(await forProject(project._id).taxonomies.countDocuments()).toBe(0);
  });
});
