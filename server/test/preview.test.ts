import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { resetRateLimits } from '../src/routes/delivery';
import { memoryStore, setStore } from '../src/services/storage';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

beforeEach(() => { setStore(memoryStore()); resetRateLimits(); });
afterEach(() => { setStore(null); });

const articleSchema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true, localized: true },
  { uid: 'slug', displayName: 'Slug', type: 'text', required: true },
  { uid: 'author', displayName: 'Author', type: 'reference', refTo: ['author'] },
];

const authorSchema: FieldDef[] = [
  { uid: 'name', displayName: 'Name', type: 'text', required: true },
];

async function actor(user: { _id: unknown }, base: string) {
  const cookie = await cookieFor(user as never);
  return {
    get: (path: string) => api().get(base + path).set('Cookie', cookie),
    post: (path: string, body: object = {}) => api().post(base + path).set('Cookie', cookie).send(body),
    put: (path: string, body: object) => api().put(base + path).set('Cookie', cookie).send(body),
    patch: (path: string, body: object) => api().patch(base + path).set('Cookie', cookie).send(body),
    del: (path: string) => api().delete(base + path).set('Cookie', cookie),
  };
}

const previewApi = (token: string) => ({
  get: (path: string) => api().get(`/v1/preview${path}`).set('Authorization', `Bearer ${token}`),
  post: (path: string, body: object = {}) => api().post(`/v1/preview${path}`).set('Authorization', `Bearer ${token}`).send(body),
});

const deliveryApi = (token: string) => ({
  get: (path: string) => api().get(`/v1/delivery${path}`).set('Authorization', `Bearer ${token}`),
});

async function setup() {
  const owner = await createUser();
  const team = await createTeam();
  const project = await createProject(team._id, [[owner, 'owner']]);
  const base = `/api/projects/${project._id}`;
  const asOwner = await actor(owner, base);
  await asOwner.post('/content-types', { title: 'Author', titleField: 'name', schema: authorSchema }).expect(201);
  await asOwner.post('/content-types', {
    title: 'Article',
    titleField: 'title',
    urlPattern: '/articles/{{slug}}',
    schema: articleSchema,
  }).expect(201);
  return { asOwner, project, owner, team };
}

describe('Environment baseUrl and content type urlPattern', () => {
  it('stores, normalizes, updates and clears baseUrl on environments', async () => {
    const { asOwner } = await setup();

    const created = await asOwner.post('/environments', {
      uid: 'preview',
      name: 'Preview',
      baseUrl: 'https://preview.example.com///',
    }).expect(201);
    expect(created.body.baseUrl).toBe('https://preview.example.com');

    await asOwner.post('/environments', {
      uid: 'bad',
      name: 'Bad',
      baseUrl: 'ftp://invalid.example.com',
    }).expect(400);

    const updated = await asOwner.patch('/environments/staging', {
      baseUrl: 'https://staging.example.com/',
    }).expect(200);
    expect(updated.body.baseUrl).toBe('https://staging.example.com');

    const cleared = await asOwner.patch('/environments/staging', { baseUrl: null }).expect(200);
    expect(cleared.body.baseUrl).toBeNull();
  });

  it('stores, validates, updates and exposes urlPattern on content types and entries', async () => {
    const { asOwner } = await setup();

    const ct = await asOwner.get('/content-types/article').expect(200);
    expect(ct.body.urlPattern).toBe('/articles/{{slug}}');

    const entry = await asOwner.post('/entries', {
      contentType: 'article',
      fields: { title: 'Draft Post', slug: 'draft-post' },
    }).expect(201);
    expect(entry.body.contentType.urlPattern).toBe('/articles/{{slug}}');

    // Invalid urlPattern is refused
    await asOwner.put('/content-types/article', {
      title: 'Article',
      description: '',
      titleField: 'title',
      urlPattern: 'no-leading-slash',
      schema: articleSchema,
      version: ct.body.version,
    }).expect(400);

    // Clearing urlPattern works without breaking changes
    const cleared = await asOwner.put('/content-types/article', {
      title: 'Article',
      description: '',
      titleField: 'title',
      urlPattern: null,
      schema: articleSchema,
      version: ct.body.version,
    }).expect(200);
    expect(cleared.body.urlPattern).toBeNull();
  });
});

describe('Preview tokens and /v1/preview Delivery API', () => {
  it('mints gpt_ preview tokens isolated from /v1/delivery and gdt_ tokens isolated from /v1/preview', async () => {
    const { asOwner } = await setup();

    const previewTok = await asOwner.post('/tokens', {
      name: 'Preview site',
      environment: 'staging',
      preview: true,
    }).expect(201);
    expect(previewTok.body.preview).toBe(true);
    expect(previewTok.body.token).toMatch(/^gpt_/);

    const deliveryTok = await asOwner.post('/tokens', {
      name: 'Live site',
      environment: 'staging',
    }).expect(201);
    expect(deliveryTok.body.preview).toBe(false);
    expect(deliveryTok.body.token).toMatch(/^gdt_/);

    // Preview token works on /v1/preview, refused on /v1/delivery
    await previewApi(previewTok.body.token).get('/content-types').expect(200);
    await deliveryApi(previewTok.body.token).get('/content-types').expect(401);

    // Delivery token works on /v1/delivery, refused on /v1/preview
    await deliveryApi(deliveryTok.body.token).get('/content-types').expect(200);
    await previewApi(deliveryTok.body.token).get('/content-types').expect(401);
  });

  it('serves live unpublished drafts via REST with include, locale, filtering and excludes trashed entries', async () => {
    const { asOwner } = await setup();
    await asOwner.put('/locales', {
      locales: [
        { code: 'en-us', name: 'English' },
        { code: 'fr-fr', name: 'French', fallback: 'en-us' },
      ],
    }).expect(200);

    const author = await asOwner.post('/entries', {
      contentType: 'author',
      fields: { name: 'Ada Lovelace' },
    }).expect(201);

    const draft = await asOwner.post('/entries', {
      contentType: 'article',
      fields: { title: 'Unpublished Draft', slug: 'unpublished-draft', author: author.body.id },
    }).expect(201);

    await asOwner.put(`/entries/${draft.body.id}/translations/fr-fr`, {
      fields: { title: 'Brouillon' },
      version: draft.body.version,
    }).expect(200);

    const trashed = await asOwner.post('/entries', {
      contentType: 'article',
      fields: { title: 'Trashed Draft', slug: 'trashed-draft' },
    }).expect(201);
    await asOwner.del(`/entries/${trashed.body.id}`).expect(204);

    const tok = (await asOwner.post('/tokens', { name: 'Preview', environment: 'staging', preview: true }).expect(201)).body.token as string;
    const p = previewApi(tok);

    // List returns live draft, excludes trashed, resolves draft references and locale
    const list = await p.get('/content-types/article/entries?include=author&locale=fr-fr&count=true').expect(200);
    expect(list.body.count).toBe(1);
    expect(list.body.entries).toHaveLength(1);
    expect(list.body.entries[0]).toMatchObject({
      id: draft.body.id,
      title: 'Unpublished Draft',
      draft: true,
      workflowStage: 'draft',
      locale: 'fr-fr',
      fields: {
        title: 'Brouillon',
        slug: 'unpublished-draft',
        author: { id: author.body.id, title: 'Ada Lovelace', draft: true },
      },
    });

    // Single entry endpoint works and trashed entry is 404
    const one = await p.get(`/content-types/article/entries/${draft.body.id}?include=author`).expect(200);
    expect(one.body.entry.fields.author.title).toBe('Ada Lovelace');
    await p.get(`/content-types/article/entries/${trashed.body.id}`).expect(404);
  });

  it('serves live unpublished drafts via /v1/preview/graphql', async () => {
    const { asOwner } = await setup();
    const author = await asOwner.post('/entries', {
      contentType: 'author',
      fields: { name: 'Grace Hopper' },
    }).expect(201);
    const draft = await asOwner.post('/entries', {
      contentType: 'article',
      fields: { title: 'GraphQL Draft', slug: 'graphql-draft', author: author.body.id },
    }).expect(201);

    const tok = (await asOwner.post('/tokens', { name: 'GQL Preview', environment: 'staging', preview: true }).expect(201)).body.token as string;
    const res = await previewApi(tok).post('/graphql', {
      query: `{
        articleList(where: { slug: { eq: "graphql-draft" } }) {
          total
          items { id title fields { slug author { title } } }
        }
      }`,
    }).expect(200);

    expect(res.body.errors).toBeUndefined();
    expect(res.body.data.articleList.total).toBe(1);
    expect(res.body.data.articleList.items[0]).toMatchObject({
      id: draft.body.id,
      title: 'GraphQL Draft',
      fields: { slug: 'graphql-draft', author: { title: 'Grace Hopper' } },
    });
  });

  it('rejects expired or revoked preview tokens', async () => {
    const { asOwner } = await setup();
    const created = await asOwner.post('/tokens', { name: 'Temp preview', environment: 'staging', preview: true }).expect(201);
    const tok = created.body.token as string;

    await collections().deliveryTokens.updateOne(
      { _id: (await collections().deliveryTokens.findOne({ name: 'Temp preview' }))!._id },
      { $set: { expiresAt: new Date(Date.now() - 60_000) } },
    );
    await previewApi(tok).get('/content-types').expect(401);
  });

  it('restricts CORS on /v1/preview to configured environment Site URL origins', async () => {
    const { asOwner } = await setup();
    await asOwner.patch('/environments/staging', { baseUrl: 'https://staging.example.com/site' }).expect(200);
    const tok = (await asOwner.post('/tokens', { name: 'CORS preview', environment: 'staging', preview: true }).expect(201)).body.token as string;

    const allowed = await api()
      .get('/v1/preview/content-types')
      .set('Authorization', `Bearer ${tok}`)
      .set('Origin', 'https://staging.example.com')
      .expect(200);
    expect(allowed.headers['access-control-allow-origin']).toBe('https://staging.example.com');
    expect(allowed.headers.vary).toContain('Origin');
    expect(allowed.headers.vary).toContain('Authorization');

    const blocked = await api()
      .get('/v1/preview/content-types')
      .set('Authorization', `Bearer ${tok}`)
      .set('Origin', 'https://untrusted.example.com')
      .expect(200);
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rate-limits /v1/preview requests per IP before token authentication', async () => {
    const prev = process.env.PREVIEW_RATE_LIMIT;
    process.env.PREVIEW_RATE_LIMIT = '3';
    try {
      for (let i = 0; i < 3; i++) {
        await api()
          .get('/v1/preview/content-types')
          .set('X-Forwarded-For', '203.0.113.77')
          .set('Authorization', 'Bearer gpt_invalid_token')
          .expect(401);
      }
      const limited = await api()
        .get('/v1/preview/content-types')
        .set('X-Forwarded-For', '203.0.113.77')
        .set('Authorization', 'Bearer gpt_invalid_token')
        .expect(429);
      expect(limited.body.details?.code).toBe('rate_limited');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    } finally {
      if (prev === undefined) delete process.env.PREVIEW_RATE_LIMIT;
      else process.env.PREVIEW_RATE_LIMIT = prev;
    }
  });
});
