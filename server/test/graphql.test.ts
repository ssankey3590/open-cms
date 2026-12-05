import { getIntrospectionQuery } from 'graphql';
import sharp from 'sharp';
import { Collection } from 'mongodb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FieldDef } from '@opencms/shared';
import { memoryStore, setStore } from '../src/services/storage';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

beforeEach(() => setStore(memoryStore()));
afterEach(() => setStore(null));

const product: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true, localized: true },
  { uid: 'price', displayName: 'Price', type: 'number' },
  { uid: 'on_sale', displayName: 'On sale', type: 'boolean' },
  { uid: 'tags', displayName: 'Tags', type: 'select', multiple: true, options: { choices: [{ value: 'home', label: 'Home' }, { value: 'garden', label: 'Garden' }] } },
  { uid: 'maker', displayName: 'Maker', type: 'reference', refTo: ['maker'] },
  { uid: 'related', displayName: 'Related', type: 'reference', refTo: ['maker', 'product'], multiple: true },
  { uid: 'photo', displayName: 'Photo', type: 'asset', options: { kind: 'image' } },
  { uid: 'body', displayName: 'Body', type: 'rich_text' },
  { uid: 'address', displayName: 'Address', type: 'global_field', globalFieldUid: 'address' },
  { uid: 'specs', displayName: 'Specs', type: 'group', fields: [{ uid: 'weight', displayName: 'Weight', type: 'number' }, { uid: 'color', displayName: 'Color', type: 'text' }] },
  {
    uid: 'sections', displayName: 'Sections', type: 'blocks', blocks: [
      { uid: 'quote', displayName: 'Quote', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'multiline', required: true }] },
      { uid: 'divider', displayName: 'Divider', type: 'group', fields: [{ uid: 'style', displayName: 'Style', type: 'text' }] },
    ],
  },
];

async function setup() {
  const owner = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner']]);
  const base = `/api/projects/${project._id}`;
  const cookie = await cookieFor(owner);
  const as = {
    post: (p: string, b: object = {}) => api().post(base + p).set('Cookie', cookie).send(b),
    put: (p: string, b: object) => api().put(base + p).set('Cookie', cookie).send(b),
    upload: (data: Buffer) => api().post(`${base}/assets`).set('Cookie', cookie).set('Content-Type', 'image/png').set('X-Filename', 'a.png').send(data),
  };
  await as.put('/locales', { locales: [{ code: 'en-us', name: 'English' }, { code: 'fr-fr', name: 'French' }] }).expect(200);
  await as.post('/global-fields', { title: 'Address', schema: [{ uid: 'city', displayName: 'City', type: 'text', required: true }] }).expect(201);
  await as.post('/content-types', { title: 'Maker', schema: [{ uid: 'title', displayName: 'Name', type: 'text', required: true, localized: true }] }).expect(201);
  await as.post('/content-types', { title: 'Product', schema: product }).expect(201);
  const token = (await as.post('/tokens', { name: 'Site', environment: 'production' })).body.token as string;
  const staging = (await as.post('/tokens', { name: 'Staging', environment: 'staging' })).body.token as string;

  const create = async (contentType: string, fields: object) => (await as.post('/entries', { contentType, fields })).body.id as string;
  const publish = (id: string, version = 1) => as.post(`/entries/${id}/publish`, { environments: ['production'], version }).expect(200);
  const gql = (query: string, variables?: object, t = token) =>
    api().post('/v1/delivery/graphql').set('Authorization', `Bearer ${t}`).send({ query, variables });
  return { as, create, publish, gql, staging };
}

describe('GraphQL delivery', () => {
  it('returns published entries with every kind of field', async () => {
    const { as, create, publish, gql } = await setup();
    const png = await sharp({ create: { width: 8, height: 6, channels: 3, background: '#000' } }).png().toBuffer();
    const img = (await as.upload(png)).body as { id: string; publicUrl: string };
    const maker = await create('maker', { title: 'Potter' });
    await publish(maker);
    const lamp = await create('product', {
      title: 'Lamp', price: 30, on_sale: true, tags: ['home'], maker, related: [maker], photo: img.id,
      body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bright' }] }] },
      address: { city: 'Oslo' }, specs: { weight: 2, color: '' }, sections: [{ _block: 'quote', text: 'Q' }, { _block: 'divider' }],
    });
    await publish(lamp);
    await create('product', { title: 'Draft only' });

    const res = await gql(`{
      productList { total items {
        id title publishedAt
        fields {
          title price on_sale tags
          maker { id title fields { title } }
          related { __typename ... on MakerEntry { fields { title } } }
          photo { width url(w: 4, format: webp) }
          body address { city } specs { weight color }
          sections { __typename ... on ProductFieldsSectionsQuote { _block text } ... on ProductFieldsSectionsDivider { _block } }
        }
      } }
    }`);
    expect(res.status).toBe(200);
    expect(res.body.errors).toBeUndefined();
    expect(res.body.data.productList).toEqual({
      total: 1,
      items: [{
        id: lamp, title: 'Lamp', publishedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
        fields: {
          title: 'Lamp', price: 30, on_sale: true, tags: ['home'],
          maker: { id: maker, title: 'Potter', fields: { title: 'Potter' } },
          related: [{ __typename: 'MakerEntry', fields: { title: 'Potter' } }],
          photo: { width: 8, url: `${img.publicUrl}?w=4&format=webp` },
          body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bright' }] }] },
          address: { city: 'Oslo' }, specs: { weight: 2, color: null },
          sections: [{ __typename: 'ProductFieldsSectionsQuote', _block: 'quote', text: 'Q' }, { __typename: 'ProductFieldsSectionsDivider', _block: 'divider' }],
        },
      }],
    });

    const one = await gql('query($id: ID!) { product(id: $id) { title } missing: product(id: "000000000000000000000000") { title } }', { id: lamp });
    expect(one.body.data).toEqual({ product: { title: 'Lamp' }, missing: null });
  });

  it('filters, orders and pages with typed inputs', async () => {
    const { create, publish, gql } = await setup();
    const maker = await create('maker', { title: 'Potter' });
    await publish(maker);
    for (const [title, price, weight] of [['Mug', 5, 1], ['Lamp', 30, 2], ['Rug', 80, 9]] as const) {
      await publish(await create('product', { title, price, maker: title === 'Rug' ? '' : maker, specs: { weight } }));
    }
    const titles = async (args: string) => {
      const res = await gql(`{ productList${args} { total items { title } } }`);
      expect(res.body.errors).toBeUndefined();
      return [res.body.data.productList.total, res.body.data.productList.items.map((i: { title: string }) => i.title)];
    };
    expect(await titles('(where: { price: { gte: 10 } }, order: [{ field: price }])')).toEqual([2, ['Lamp', 'Rug']]);
    expect(await titles('(where: { specs: { weight: { lt: 2 } } })')).toEqual([1, ['Mug']]);
    expect(await titles('(where: { OR: [{ title: { contains: "UG" } }, { price: { eq: 30 } }] }, order: [{ field: title, direction: DESC }])')).toEqual([3, ['Rug', 'Mug', 'Lamp']]);
    expect(await titles(`(where: { maker: { eq: "${maker}" }, price: { in: [5, 80] } })`)).toEqual([1, ['Mug']]);
    expect(await titles('(where: { maker: { exists: false } })')).toEqual([1, ['Rug']]);
    expect(await titles('(order: [{ field: specs_weight, direction: DESC }], limit: 1, skip: 1)')).toEqual([3, ['Lamp']]);

    const bad = await gql('{ productList(where: { price: {} }) { total } }');
    expect(bad.body.errors[0]).toMatchObject({ message: 'Give "price" a value or an operator', extensions: { code: 'BAD_USER_INPUT' } });
    expect((await gql('{ productList(limit: 500) { total } }')).body.errors[0].message).toBe('limit must be 1 to 100');
    expect((await gql('{ productList(where: { price: { gte: "ten" } }) { total } }')).status).toBe(400);   // a schema error
  });

  it('reads in a locale, following references', async () => {
    const { as, create, publish, gql } = await setup();
    const maker = await create('maker', { title: 'Potter' });
    await as.put(`/entries/${maker}/translations/fr-fr`, { fields: { title: 'Potier' }, version: 1 }).expect(200);
    await publish(maker, 2);
    const mug = await create('product', { title: 'Mug', price: 5, maker });
    await as.put(`/entries/${mug}/translations/fr-fr`, { fields: { title: 'Tasse' }, version: 1 }).expect(200);
    await publish(mug, 2);

    const res = await gql('{ fr: productList(locale: "fr-FR") { items { locale fields { title price maker { fields { title } } } } } en: productList { items { fields { title } } } locales { code } defaultLocale }');
    expect(res.body.data).toEqual({
      fr: { items: [{ locale: 'fr-fr', fields: { title: 'Tasse', price: 5, maker: { fields: { title: 'Potier' } } } }] },
      en: { items: [{ fields: { title: 'Mug' } }] },
      locales: [{ code: 'en-us' }, { code: 'fr-fr' }],
      defaultLocale: 'en-us',
    });
    const unknown = await gql('{ productList(locale: "de-de") { total } }');
    expect(unknown.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
  });

  it('only shows what is published in the token\'s environment', async () => {
    const { create, publish, gql, staging } = await setup();
    const maker = await create('maker', { title: 'Unpublished maker' });
    await publish(await create('product', { title: 'Mug', maker, related: [maker] }));
    expect((await gql('{ productList { items { fields { maker { title } related { id } } } } }')).body.data.productList.items).toEqual([{ fields: { maker: null, related: [] } }]);
    expect((await gql('{ productList { total } }', undefined, staging)).body.data.productList.total).toBe(0);
  });

  it('reads linked entries in batches, not one by one', async () => {
    const { create, publish, gql } = await setup();
    for (let i = 0; i < 5; i++) {
      const maker = await create('maker', { title: `Maker ${i}` });
      await publish(maker);
      await publish(await create('product', { title: `P${i}`, maker, related: [maker] }));
    }
    const find = vi.spyOn(Collection.prototype, 'find');
    try {
      const res = await gql('{ productList { items { fields { maker { title } related { title } } } } }');
      expect(res.body.data.productList.items).toHaveLength(5);
      // The list, then every maker and related entry together.
      expect(find.mock.contexts.filter(c => (c as Collection).collectionName === 'published_entries')).toHaveLength(2);
    } finally {
      find.mockRestore();
    }
  });

  it('follows the content model as it changes', async () => {
    const { as, gql } = await setup();
    expect((await gql('{ makerList { items { fields { country } } } }')).status).toBe(400);
    await as.put('/content-types/maker', {
      title: 'Maker', titleField: 'title', version: 1,
      schema: [{ uid: 'title', displayName: 'Name', type: 'text', required: true }, { uid: 'country', displayName: 'Country', type: 'text' }],
    }).expect(200);
    expect((await gql('{ makerList { items { fields { country } } } }')).status).toBe(200);
  });

  it('refuses what it can\'t or shouldn\'t run', async () => {
    const { gql } = await setup();
    expect((await api().post('/v1/delivery/graphql').send({ query: '{ locales { code } }' })).status).toBe(401);
    expect((await gql('{ productList { total')).body.errors[0].message).toMatch(/Syntax Error/);
    expect((await gql('mutation { x }')).body.errors[0].message).toBe('The Delivery API only answers queries');
    const deep = `{ productList { items { ${'fields { related { ... on ProductEntry { '.repeat(7)}id${' } } }'.repeat(7)} } } }`;
    expect((await gql(deep)).body.errors[0].message).toBe('A query can be at most 15 levels deep');
    const wide = `{ ${Array.from({ length: 21 }, (_, i) => `a${i}: defaultLocale`).join(' ')} }`;
    expect((await gql(wide)).body.errors[0].message).toBe('A query can ask for at most 20 root fields');
    expect((await api().post('/v1/delivery/graphql').set('Authorization', 'Bearer x').send({ nope: 1 })).status).toBe(401);
  });

  it('answers introspection, for GraphQL tools', async () => {
    const { gql } = await setup();
    const res = await gql(getIntrospectionQuery());
    expect(res.status).toBe(200);
    const names = res.body.data.__schema.types.map((t: { name: string }) => t.name);
    expect(names).toEqual(expect.arrayContaining(['ProductEntry', 'ProductFields', 'ProductWhere', 'Address', 'Asset', 'Entry']));
  });
});