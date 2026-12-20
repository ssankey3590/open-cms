import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { collections } from '../src/db/mongo';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

async function setup() {
  const owner = await createUser({ name: 'Owner' });
  const editor = await createUser({ name: 'Editor' });
  const subscriber = await createUser({ name: 'Subscriber' });
  const team = await createTeam([[owner, 'team_owner']]);
  const project = await createProject(team._id, [
    [owner, 'owner'],
    [editor, 'editor'],
    [subscriber, 'subscriber'],
  ]);
  const ownerCookie = await cookieFor(owner);
  const editorCookie = await cookieFor(editor);
  const subscriberCookie = await cookieFor(subscriber);
  const base = `/api/projects/${project._id.toHexString()}`;

  // Add French locale so translation duplication can be tested.
  await api().put(`${base}/locales`).set('Cookie', ownerCookie).send({
    locales: [
      { code: 'en-us', name: 'English' },
      { code: 'fr', name: 'French', fallback: 'en-us' },
    ],
  }).expect(200);

  // Content types: tag -> author -> article
  await api().post(`${base}/content-types`).set('Cookie', ownerCookie).send({
    uid: 'tag',
    title: 'Tag',
    titleField: 'name',
    schema: [
      { uid: 'name', displayName: 'Name', type: 'text', required: true },
    ],
  }).expect(201);

  await api().post(`${base}/content-types`).set('Cookie', ownerCookie).send({
    uid: 'author',
    title: 'Author',
    titleField: 'name',
    schema: [
      { uid: 'name', displayName: 'Name', type: 'text', required: true },
      { uid: 'bio', displayName: 'Bio', type: 'text', required: true },
      { uid: 'topic', displayName: 'Topic', type: 'reference', refTo: ['tag'] },
    ],
  }).expect(201);

  await api().post(`${base}/content-types`).set('Cookie', ownerCookie).send({
    uid: 'article',
    title: 'Article',
    titleField: 'title',
    schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true, localized: true },
      { uid: 'slug', displayName: 'Slug', type: 'text', unique: true, options: { format: 'slug' } },
      { uid: 'author', displayName: 'Author', type: 'reference', refTo: ['author'] },
      { uid: 'related', displayName: 'Related', type: 'reference', multiple: true, refTo: ['article'] },
    ],
  }).expect(201);

  return { owner, editor, subscriber, project, ownerCookie, editorCookie, subscriberCookie, base };
}

describe('Entry duplication', () => {
  it('duplicates an entry as a new draft, clears unique fields, copies translations, drops trashed refs, and audits', async () => {
    const { ownerCookie, subscriberCookie, base } = await setup();

    const author = (await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'author',
      fields: { name: 'Ada', bio: 'Mathematician' },
    }).expect(201)).body;

    const otherArticle = (await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'article',
      fields: { title: 'Other', slug: 'other' },
    }).expect(201)).body;

    const article = (await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'article',
      fields: { title: 'Hello', slug: 'hello', author: author.id, related: [otherArticle.id] },
    }).expect(201)).body;

    // Add a French translation
    await api().put(`${base}/entries/${article.id}/translations/fr`).set('Cookie', ownerCookie).send({
      fields: { title: 'Bonjour' },
      version: article.version,
    }).expect(200);

    // Trash `otherArticle` so its reference becomes stale
    await api().delete(`${base}/entries/${otherArticle.id}`).set('Cookie', ownerCookie).expect(204);

    // Subscriber cannot duplicate (no entries.create)
    await api().post(`${base}/entries/${article.id}/duplicate`).set('Cookie', subscriberCookie).send({}).expect(403);

    // Owner duplicates
    const dup = (await api().post(`${base}/entries/${article.id}/duplicate`).set('Cookie', ownerCookie).send({}).expect(201)).body;
    expect(dup.id).not.toBe(article.id);
    expect(dup.title).toBe('Hello (copy)');
    expect(dup.fields.title).toBe('Hello (copy)');
    expect(dup.fields.slug).toBe('');
    expect(dup.fields.author).toBe(author.id);
    expect(dup.fields.related).toEqual([]);
    expect(dup.translations).toEqual({ fr: { title: 'Bonjour' } });
    expect(dup.workflowStage).toBe('draft');
    expect(dup.version).toBe(1);
    expect(dup.clearedUniqueFields).toEqual(['slug']);
    expect(dup.droppedReferences).toBe(1);

    // History records 'duplicated'
    const versions = (await api().get(`${base}/entries/${dup.id}/versions`).set('Cookie', ownerCookie).expect(200)).body;
    expect(versions[0].reason).toBe('duplicated');
    expect(versions[0].duplicatedFrom).toBe(article.id);

    // Audit records 'entry.duplicated'
    const audit = await collections().auditLog.findOne({ action: 'entry.duplicated', 'target.id': new ObjectId(dup.id) });
    expect(audit).not.toBeNull();
    expect(audit!.details.duplicatedFrom).toBe(article.id);

    // Duplicating with custom title and copyTranslations: false
    const dup2 = (await api().post(`${base}/entries/${article.id}/duplicate`).set('Cookie', ownerCookie).send({
      title: 'Fresh Draft',
      copyTranslations: false,
    }).expect(201)).body;
    expect(dup2.title).toBe('Fresh Draft');
    expect(dup2.translations).toEqual({});
  });
});

describe('Incoming references ("Where used")', () => {
  it('lists live entries referencing an entry with paths and published status, excluding trashed entries', async () => {
    const { ownerCookie, base } = await setup();

    const author = (await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'author',
      fields: { name: 'Grace', bio: 'Compiler pioneer' },
    }).expect(201)).body;

    const a1 = (await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'article',
      fields: { title: 'Post One', slug: 'post-one', author: author.id },
    }).expect(201)).body;

    const a2 = (await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'article',
      fields: { title: 'Post Two', slug: 'post-two', author: author.id },
    }).expect(201)).body;

    // Publish Post One
    await api().post(`${base}/entries/${a1.id}/publish`).set('Cookie', ownerCookie).send({
      environments: ['production'],
      version: a1.version,
    }).expect(200);

    const refs1 = (await api().get(`${base}/entries/${author.id}/references`).set('Cookie', ownerCookie).expect(200)).body;
    expect(refs1.total).toBe(2);
    const byId = new Map(refs1.items.map((i: { id: string }) => [i.id, i]));
    expect(byId.get(a1.id)).toMatchObject({
      id: a1.id,
      title: 'Post One',
      contentType: { uid: 'article', title: 'Article' },
      publishedIn: ['production'],
      paths: ['author'],
    });
    expect(byId.get(a2.id)).toMatchObject({
      id: a2.id,
      title: 'Post Two',
      publishedIn: [],
      paths: ['author'],
    });

    // Trashing Post Two removes it from Where used
    await api().delete(`${base}/entries/${a2.id}`).set('Cookie', ownerCookie).expect(204);
    const refs2 = (await api().get(`${base}/entries/${author.id}/references`).set('Cookie', ownerCookie).expect(200)).body;
    expect(refs2.total).toBe(1);
    expect(refs2.items[0].id).toBe(a1.id);
  });
});

describe('Reference-aware publishing', () => {
  it('checks outgoing references recursively and publishes them atomically with the main entry', async () => {
    const { ownerCookie, base } = await setup();

    const tag = (await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'tag',
      fields: { name: 'Engineering' },
    }).expect(201)).body;

    const author = (await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'author',
      fields: { name: 'Linus', bio: 'Kernel author', topic: tag.id },
    }).expect(201)).body;

    const article = (await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'article',
      fields: { title: 'Deep Dive', slug: 'deep-dive', author: author.id },
    }).expect(201)).body;

    // Pre-flight check shows both author (depth 1) and tag (depth 2) as unpublished & publishable
    const check = (await api().get(`${base}/entries/${article.id}/publish-check?environment=production`).set('Cookie', ownerCookie).expect(200)).body;
    expect(check.environment).toBe('production');
    expect(check.summary).toMatchObject({ unpublished: 2, outdated: 0, blocked: 0, publishable: 2 });
    expect(check.items.map((i: { id: string; depth: number; status: string }) => ({ id: i.id, depth: i.depth, status: i.status }))).toEqual([
      { id: author.id, depth: 1, status: 'unpublished' },
      { id: tag.id, depth: 2, status: 'unpublished' },
    ]);

    // Publish with includeReferences: true
    const pub = (await api().post(`${base}/entries/${article.id}/publish`).set('Cookie', ownerCookie).send({
      environments: ['production'],
      version: article.version,
      includeReferences: true,
    }).expect(200)).body;
    expect(pub.published.map((p: { environment: string }) => p.environment)).toContain('production');
    expect(pub.publishedReferences).toHaveLength(2);

    // Now publish-check reports all published
    const checkAfter = (await api().get(`${base}/entries/${article.id}/publish-check?environment=production`).set('Cookie', ownerCookie).expect(200)).body;
    expect(checkAfter.summary).toMatchObject({ unpublished: 0, outdated: 0, blocked: 0, publishable: 0 });

    // Edit author -> becomes outdated
    await api().put(`${base}/entries/${author.id}`).set('Cookie', ownerCookie).send({
      fields: { name: 'Linus Torvalds', bio: 'Kernel author', topic: tag.id },
      version: author.version,
    }).expect(200);

    const checkOutdated = (await api().get(`${base}/entries/${article.id}/publish-check?environment=production`).set('Cookie', ownerCookie).expect(200)).body;
    expect(checkOutdated.summary).toMatchObject({ unpublished: 0, outdated: 1, publishable: 1 });
  });

  it('refuses atomic publish-with-references when a referenced entry fails validation, publishing nothing', async () => {
    const { ownerCookie, base } = await setup();

    // Author is missing required 'bio'
    const incompleteAuthor = (await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'author',
      fields: { name: 'Incomplete' },
    }).expect(201)).body;

    const article = (await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'article',
      fields: { title: 'Post', slug: 'post', author: incompleteAuthor.id },
    }).expect(201)).body;

    const check = (await api().get(`${base}/entries/${article.id}/publish-check?environment=production`).set('Cookie', ownerCookie).expect(200)).body;
    expect(check.items[0]).toMatchObject({ id: incompleteAuthor.id, ready: false });
    expect(check.items[0].problem).toBeTruthy();

    // Attempting publish with includeReferences fails with 409 and publishes nothing
    const res = await api().post(`${base}/entries/${article.id}/publish`).set('Cookie', ownerCookie).send({
      environments: ['production'],
      version: article.version,
      includeReferences: true,
    }).expect(409);
    expect(res.body.details?.code).toBe('publish_problems');

    const loaded = (await api().get(`${base}/entries/${article.id}`).set('Cookie', ownerCookie).expect(200)).body;
    expect(loaded.published).toEqual([]);
  });
});
