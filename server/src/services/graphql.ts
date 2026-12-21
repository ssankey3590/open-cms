// GraphQL for the Delivery API: POST /v1/delivery/graphql with a delivery token. The
// schema is built per project from its content model and cached until that changes.
// It reads the same published copies as the REST endpoints, and filters go through
// the same query builder (deliveryQuery.ts): typed `where` inputs are turned into the
// REST `where` JSON, so the checks and limits are the same.
//
//   { articleList(where: { price: { gte: 10 } }, order: [{ field: published_at, direction: DESC }], limit: 10) {
//       total items { id title fields { title author { title } hero { url(w: 400) } } } } }
import {
  GraphQLBoolean,
  GraphQLEnumType,
  GraphQLError,
  GraphQLFloat,
  GraphQLID,
  GraphQLInputObjectType,
  GraphQLInt,
  GraphQLInterfaceType,
  GraphQLList,
  GraphQLNonNull,
  GraphQLObjectType,
  GraphQLScalarType,
  GraphQLSchema,
  GraphQLString,
  GraphQLUnionType,
  Kind,
  execute,
  parse,
  specifiedRules,
  validate,
  type DocumentNode,
  type GraphQLFieldConfig,
  type GraphQLInputFieldConfigMap,
  type GraphQLInputType,
  type GraphQLOutputType,
  type SelectionSetNode,
} from 'graphql';
import { ObjectId } from 'mongodb';
import { BLOCK_KEY, ENTRY_ID_PATTERN, isTableValue, localizedValues, resolveSchema, type FieldDef, type TableValue, type TaxonomyMap } from '@opencms/shared';
import { collections } from '../db/mongo';
import { forProject, type ProjectRepos } from '../db/projectScope';
import type { ContentTypeDoc, EntryDoc, GlobalFieldDoc, ProjectDoc, PublishedEntryDoc, TaxonomyDoc } from '../db/schema';
import { HttpError } from '../http/errors';
import { assetsByIds, deliveryAsset, expandAssets } from './assets';
import { QueryError, buildFilter, parseOrder, parseSearchQuery } from './deliveryQuery';
import { notTrashed } from './entries';
import { chainFor, projectLocales, publishedLocaleFilter, resolvePublishedChain } from './locales';
import { deliveryEntry, draftDeliveryEntry } from './publishing';

export const GRAPHQL_LIMITS = { maxQueryLength: 20_000, maxTokens: 5_000, maxDepth: 15, maxFields: 1_000, maxRootFields: 20, maxLimit: 100, maxSkip: 10_000 } as const;

type Delivered = ReturnType<typeof deliveryEntry> & { locale: string };
type Values = Record<string, unknown>;
// What resolvers get as their parent: an entry, or a set of field values (an entry's
// fields, a group, a block), with the locale chain they were read in (references follow it).
interface EntryNode { entry: Delivered; chain: string[] }
interface ValuesNode { v: Values; chain: string[] }

interface Context {
  repos: ProjectRepos;
  environment: string;
  preview: boolean;
  project: ProjectDoc;
  model: Model;
  load: (id: string, chain: string[]) => Promise<Delivered | null>;
}

interface Model {
  contentTypes: ContentTypeDoc[];
  globalFields: GlobalFieldDoc[];
  taxonomies: TaxonomyDoc[];
  taxonomyMap: TaxonomyMap;
  resolved: Map<string, FieldDef[]>;   // content type uid → schema with global fields resolved
}

// ── Values ───────────────────────────────────────────────────────────────────

const isObject = (v: unknown): v is Values => !!v && typeof v === 'object' && !Array.isArray(v);
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const isEmpty = (v: unknown) => v === undefined || v === null || v === '';
const nn = <T extends GraphQLOutputType | GraphQLInputType>(t: T) => new GraphQLNonNull(t);
const listOf = <T extends GraphQLOutputType>(t: T) => nn(new GraphQLList(nn(t)));

function userError(err: unknown): never {
  if (err instanceof QueryError || (err instanceof HttpError && err.status < 500)) {
    throw new GraphQLError(err.message, { extensions: { code: 'BAD_USER_INPUT' } });
  }
  throw err;
}

// Published (or draft in preview mode) copies in a locale, with assets expanded.
async function deliver(ctx: Pick<Context, 'repos' | 'model'>, docs: (PublishedEntryDoc | EntryDoc)[], chain: string[], preview = false): Promise<Delivered[]> {
  const out = docs.map(d => {
    const schema = ctx.model.resolved.get(d.contentTypeUid) ?? [];
    const base = preview ? draftDeliveryEntry(d as EntryDoc) : deliveryEntry(d as PublishedEntryDoc);
    const values = chain.length > 1 ? localizedValues(schema, d.fields, d.translations, chain) : structuredClone(d.fields);
    return { ...base, locale: chain[0]!, fields: values };
  });
  for (const uid of new Set(out.map(e => e.contentType))) {
    await expandAssets(ctx.repos, ctx.model.resolved.get(uid) ?? [], out.filter(e => e.contentType === uid).map(e => e.fields));
  }
  return out;
}

// Linked entries, fetched in batches: every reference resolved in one step of the
// query is one database read.
function entryLoader(ctx: Omit<Context, 'load'>): Context['load'] {
  const cache = new Map<string, Promise<Delivered | null>>();
  let queue: { id: string; chain: string[]; resolve: (e: Delivered | null) => void; reject: (err: unknown) => void }[] = [];
  const flush = async () => {
    const batch = queue;
    queue = [];
    const byChain = new Map<string, typeof batch>();
    for (const q of batch) byChain.set(q.chain.join(','), [...(byChain.get(q.chain.join(',')) ?? []), q]);
    for (const items of byChain.values()) {
      try {
        const ids = [...new Set(items.map(i => i.id))].map(id => new ObjectId(id));
        const docs = ctx.preview
          ? await ctx.repos.entries.find({ _id: { $in: ids }, ...notTrashed }).toArray()
          : await ctx.repos.published.find({ environment: ctx.environment, entryId: { $in: ids } }).toArray();
        const found = new Map((await deliver(ctx, docs, items[0]!.chain, ctx.preview)).map(e => [e.id, e]));
        items.forEach(i => i.resolve(found.get(i.id) ?? null));
      } catch (err) {
        items.forEach(i => i.reject(err));
      }
    }
  };
  return (id, chain) => {
    if (!ENTRY_ID_PATTERN.test(id)) return Promise.resolve(null);
    const key = `${chain.join(',')}|${id}`;
    let p = cache.get(key);
    if (!p) {
      p = new Promise((resolve, reject) => {
        queue.push({ id, chain, resolve, reject });
        if (queue.length === 1) setImmediate(() => void flush());
      });
      cache.set(key, p);
    }
    return p;
  };
}

// ── The schema ───────────────────────────────────────────────────────────────

const pascal = (uid: string) => uid.split('_').filter(Boolean).map(p => p[0]!.toUpperCase() + p.slice(1)).join('');
const camel = (uid: string) => { const p = pascal(uid); return p[0]!.toLowerCase() + p.slice(1); };
const describe = (f: { displayName: string; helpText?: string }) => [f.displayName, f.helpText].filter(Boolean).join(': ');

const JSONScalar = new GraphQLScalarType({
  name: 'JSON',
  description: 'JSON data: rich text comes as a ProseMirror (TipTap) document.',
  serialize: v => v,
  parseValue: () => { throw new TypeError('JSON is only used in results'); },
  parseLiteral: () => { throw new TypeError('JSON is only used in results'); },
});

const AssetFit = new GraphQLEnumType({ name: 'AssetFit', values: { cover: {}, contain: {}, inside: {} } });
const AssetFormat = new GraphQLEnumType({ name: 'AssetFormat', values: { webp: {}, jpeg: {}, png: {}, avif: {} } });

const FocalPointType = new GraphQLObjectType({
  name: 'FocalPoint',
  description: 'Normalized 0..1 coordinates marking an image subject for fit=cover cropping',
  fields: {
    x: { type: nn(GraphQLFloat) },
    y: { type: nn(GraphQLFloat) },
  },
});

const AssetType = new GraphQLObjectType<ReturnType<typeof deliveryAsset> & { caption?: string }>({
  name: 'Asset',
  fields: {
    id: { type: nn(GraphQLID) },
    filename: { type: nn(GraphQLString) },
    title: { type: nn(GraphQLString) },
    alt: { type: nn(GraphQLString) },
    contentType: { type: nn(GraphQLString) },
    kind: { type: nn(GraphQLString), description: 'image, video, audio or document' },
    size: { type: nn(GraphQLInt), description: 'Bytes' },
    width: { type: GraphQLInt, description: 'Images only, in pixels' },
    height: { type: GraphQLInt },
    focalPoint: { type: FocalPointType, description: 'Images only, normalized 0..1 focal point', resolve: a => a.focalPoint ?? null },
    tags: { type: listOf(GraphQLString), description: 'Lowercased tags on this asset', resolve: a => a.tags ?? [] },
    copyright: { type: nn(GraphQLString), resolve: a => a.copyright ?? '' },
    credit: { type: nn(GraphQLString), resolve: a => a.credit ?? '' },
    caption: { type: nn(GraphQLString), description: 'The caption an entry gives the file (empty outside an entry)', resolve: a => a.caption ?? '' },
    url: {
      type: nn(GraphQLString),
      description: 'Public URL. Images can be resized and converted on the way.',
      args: {
        w: { type: GraphQLInt },
        h: { type: GraphQLInt },
        fit: { type: AssetFit },
        format: { type: AssetFormat },
        q: { type: GraphQLInt },
        fp: { type: GraphQLString, description: 'Override focal point as "x,y" (0..1)' },
      },
      resolve: (a, args: Record<string, string | number | null | undefined>) => {
        const params = new URLSearchParams(Object.entries(args).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)]));
        return params.size ? `${a.url}?${params}` : a.url;
      },
    },
  },
});

const DiagramImageType = new GraphQLObjectType({
  name: 'DiagramImage',
  description: 'A diagram rendered to a PNG (2× its width and height)',
  fields: {
    url: { type: nn(GraphQLString), description: 'Public URL; it changes when the diagram does' },
    width: { type: nn(GraphQLInt) },
    height: { type: nn(GraphQLInt) },
  },
});

const DiagramType = new GraphQLObjectType({
  name: 'Diagram',
  description: 'A draw.io diagram',
  fields: {
    xml: { type: nn(GraphQLString), description: 'The draw.io XML (what a .drawio file holds)' },
    caption: { type: nn(GraphQLString), description: 'Printed under the picture (empty when none)' },
    image: { type: DiagramImageType, description: 'The rendered picture; null if it couldn’t be drawn' },
  },
});

const TableType = new GraphQLObjectType<TableValue>({
  name: 'Table',
  description: 'Rows and columns of text',
  fields: {
    header: { type: listOf(GraphQLString), description: 'Column names' },
    rows: { type: nn(new GraphQLList(listOf(GraphQLString))), description: 'A cell per column in each row' },
  },
});

const LocaleType = new GraphQLObjectType({
  name: 'Locale',
  fields: { code: { type: nn(GraphQLString) }, name: { type: nn(GraphQLString) }, fallback: { type: GraphQLString } },
});

const TaxonomyTermType = new GraphQLObjectType({
  name: 'TaxonomyTerm',
  description: 'One term in a project taxonomy',
  fields: {
    uid: { type: nn(GraphQLString) },
    name: { type: nn(GraphQLString) },
    parentUid: { type: GraphQLString },
  },
});

const TaxonomyType = new GraphQLObjectType({
  name: 'Taxonomy',
  description: 'A project taxonomy and its hierarchical terms',
  fields: {
    uid: { type: nn(GraphQLString) },
    name: { type: nn(GraphQLString) },
    description: { type: nn(GraphQLString) },
    terms: { type: listOf(TaxonomyTermType) },
  },
});

const OrderDirection = new GraphQLEnumType({ name: 'OrderDirection', values: { ASC: {}, DESC: {} } });

const FILTER_OPS = {
  StringFilter: ['eq', 'ne', 'in', 'nin', 'lt', 'lte', 'gt', 'gte', 'contains', 'startsWith', 'exists'],
  FloatFilter: ['eq', 'ne', 'in', 'nin', 'lt', 'lte', 'gt', 'gte', 'exists'],
  BooleanFilter: ['eq', 'ne', 'exists'],
  IdFilter: ['eq', 'ne', 'in', 'nin', 'exists'],
  TaxonomyFilter: ['eq', 'ne', 'in', 'nin', 'under', 'exists'],
} as const;
const filterType = (name: keyof typeof FILTER_OPS, scalar: GraphQLScalarType, description: string) => new GraphQLInputObjectType({
  name,
  description,
  fields: Object.fromEntries(FILTER_OPS[name].map(op => [op, {
    type: op === 'exists' ? GraphQLBoolean : op === 'in' || op === 'nin' ? new GraphQLList(nn(scalar)) : scalar,
    ...(op === 'exists' && { description: 'Filled in (true) or empty (false)' }),
    ...(op === 'under' && { description: 'Matches this term and all of its descendant terms' }),
    ...((op === 'contains' || op === 'startsWith') && { description: 'Literal text, ignoring case' }),
  }])),
});
const FILTERS = {
  string: filterType('StringFilter', GraphQLString, 'Text, dates (YYYY-MM-DD or ISO-8601 date-time) and choices'),
  number: filterType('FloatFilter', GraphQLFloat, 'Numbers'),
  boolean: filterType('BooleanFilter', GraphQLBoolean, 'Checkboxes'),
  id: filterType('IdFilter', GraphQLID, 'References, by the linked entry’s id'),
  taxonomy: filterType('TaxonomyFilter', GraphQLString, 'Taxonomy terms, by term uid (use `under` to match descendants)'),
};

// How to turn a `where` input into the REST query: per input type, what each key is.
type WhereKey = { kind: 'filter' } | { kind: 'nested'; type: string } | { kind: 'logic' };

export function buildSchema(model: Model): { schema: GraphQLSchema; where: Map<string, Map<string, WhereKey>> } {
  const taken = new Set([
    'Query', 'Entry', 'Asset', 'Table', 'JSON', 'Locale', 'Taxonomy', 'TaxonomyTerm', 'AssetFit', 'AssetFormat', 'OrderDirection',
    ...Object.keys(FILTER_OPS), 'String', 'Int', 'Float', 'Boolean', 'ID',
  ]);
  const unique = (name: string, used = taken) => {
    let n = name;
    for (let i = 2; used.has(n); i++) n = `${name}${i}`;
    used.add(n);
    return n;
  };
  const globals = new Map(model.globalFields.map(g => [g.uid, g]));
  const contentTypes = [...model.contentTypes].sort((a, b) => a.uid.localeCompare(b.uid));
  const names = new Map(contentTypes.map(ct => [ct.uid, unique(`${pascal(ct.uid)}Entry`)]));
  const entryTypes = new Map<string, GraphQLObjectType>();

  const system: Record<string, GraphQLFieldConfig<EntryNode, Context>> = {
    id: { type: nn(GraphQLID), resolve: n => n.entry.id },
    contentType: { type: nn(GraphQLString), resolve: n => n.entry.contentType },
    title: { type: nn(GraphQLString), resolve: n => n.entry.title },
    version: { type: nn(GraphQLInt), resolve: n => n.entry.version },
    publishedAt: { type: nn(GraphQLString), description: 'ISO 8601', resolve: n => new Date(n.entry.publishedAt).toISOString() },
    locale: { type: nn(GraphQLString), description: 'The locale of the fields', resolve: n => n.entry.locale },
  };
  const EntryInterface: GraphQLInterfaceType = new GraphQLInterfaceType({
    name: 'Entry',
    description: 'Any published entry. Ask for a content type’s fields with `... on ArticleEntry { fields { … } }`.',
    fields: Object.fromEntries(Object.entries(system).map(([k, f]) => [k, { type: f.type, description: f.description }])),
    resolveType: (n: EntryNode) => names.get(n.entry.contentType),
  });

  // ── Output types ──
  const globalTypes = new Map<string, GraphQLObjectType | null>();
  const globalType = (uid: string) => {
    if (!globalTypes.has(uid)) {
      const g = globals.get(uid);
      globalTypes.set(uid, g ? objectType(unique(pascal(g.uid)), g.schema, g.title) : null);
    }
    return globalTypes.get(uid)!;
  };

  const loadRef = async (f: Extract<FieldDef, { type: 'reference' }>, id: unknown, n: ValuesNode, ctx: Context): Promise<EntryNode | null> => {
    if (typeof id !== 'string') return null;
    const e = await ctx.load(id, n.chain);
    return e && f.refTo.includes(e.contentType) ? { entry: e, chain: n.chain } : null;
  };

  function fieldConfig(f: FieldDef, parent: string): GraphQLFieldConfig<ValuesNode, Context> | null {
    const description = describe(f);
    const value = (n: ValuesNode) => n.v[f.uid];
    const scalar = (type: GraphQLScalarType) => f.multiple
      ? { type: listOf(type), description, resolve: (n: ValuesNode) => asList(value(n)).filter(x => !isEmpty(x)) }
      : { type, description, resolve: (n: ValuesNode) => (isEmpty(value(n)) ? null : value(n)) };
    const nested = (type: GraphQLObjectType | null) => {
      if (!type) return null;
      const wrap = (x: unknown, n: ValuesNode) => (isObject(x) ? { v: x, chain: n.chain } : null);
      return f.multiple
        ? { type: listOf(type), description, resolve: (n: ValuesNode) => asList(value(n)).map(x => wrap(x, n)).filter(Boolean) }
        : { type, description, resolve: (n: ValuesNode) => wrap(value(n), n) };
    };

    switch (f.type) {
      case 'text': case 'multiline': case 'date': case 'select': case 'taxonomy': case 'auto_id': case 'parent_id':
        return scalar(GraphQLString);
      case 'child_ids':
        return { type: listOf(GraphQLString), description, resolve: n => asList(value(n)).filter(x => typeof x === 'string') };
      case 'number':
        return scalar(GraphQLFloat);
      case 'boolean':
        return scalar(GraphQLBoolean);
      case 'rich_text':
        return { type: JSONScalar, description, resolve: n => value(n) ?? null };
      case 'table':
        return { type: TableType, description, resolve: n => (isTableValue(value(n)) ? value(n) : null) };
      case 'diagram':
        return { type: DiagramType, description, resolve: n => (isObject(value(n)) ? value(n) : null) };
      case 'asset':
        return f.multiple
          ? { type: listOf(AssetType), description, resolve: n => asList(value(n)).filter(isObject) }
          : { type: AssetType, description, resolve: n => (isObject(value(n)) ? value(n) : null) };
      case 'reference': {
        const targets = f.refTo.filter(u => names.has(u));
        // One content type: its own type. Several: the Entry interface (`... on PersonEntry`).
        const type = (): GraphQLObjectType | GraphQLInterfaceType => (targets.length === 1 ? entryTypes.get(targets[0]!)! : EntryInterface);
        return f.multiple
          ? {
            get type() { return listOf(type()); }, description,
            resolve: async (n, _a, ctx) => (await Promise.all(asList(value(n)).map(id => loadRef(f, id, n, ctx)))).filter(Boolean),
          }
          : { get type() { return type(); }, description, resolve: (n, _a, ctx) => loadRef(f, value(n), n, ctx) };
      }
      case 'group':
        return nested(objectType(unique(`${parent}${pascal(f.uid)}`), f.fields));
      case 'global_field':
        return nested(globalType(f.globalFieldUid));
      case 'blocks': {
        const unionName = unique(`${parent}${pascal(f.uid)}`);
        const members = new Map(f.blocks.map(b => [b.uid, objectType(unique(`${unionName}${pascal(b.uid)}`), b.fields, b.displayName, true)!]));
        if (members.size === 0) return null;
        const union = new GraphQLUnionType({
          name: unionName,
          types: [...members.values()],
          resolveType: (n: ValuesNode) => members.get(String(n.v[BLOCK_KEY]))?.name,
        });
        return {
          type: listOf(union), description,
          // Items of a block type removed from the schema are left out.
          resolve: n => asList(value(n)).filter(x => isObject(x) && members.has(String(x[BLOCK_KEY]))).map(x => ({ v: x as Values, chain: n.chain })),
        };
      }
    }
  }

  // An object type for a set of fields; null when there are none (GraphQL needs one).
  function objectType(name: string, fields: FieldDef[], description?: string, isBlock = false): GraphQLObjectType | null {
    const configs = () => {
      const out: Record<string, GraphQLFieldConfig<ValuesNode, Context>> = {};
      if (isBlock) out[BLOCK_KEY] = { type: nn(GraphQLString), description: 'The block type’s uid', resolve: n => n.v[BLOCK_KEY] };
      for (const f of fields) {
        const c = fieldConfig(f, name);
        if (c) out[f.uid] = c;
      }
      return out;
    };
    // Built eagerly, so empty types can be left out; references are resolved lazily (getters above).
    const built = configs();
    if (Object.keys(built).length === 0) return null;
    return new GraphQLObjectType<ValuesNode, Context>({ name, description, fields: built });
  }

  for (const ct of contentTypes) {
    const base = names.get(ct.uid)!.replace(/Entry\d*$/, '');
    const fieldsType = objectType(unique(`${base}Fields`), ct.schema, ct.title);
    entryTypes.set(ct.uid, new GraphQLObjectType<EntryNode, Context>({
      name: names.get(ct.uid)!,
      description: [ct.title, ct.description].filter(Boolean).join(': '),
      interfaces: [EntryInterface],
      fields: {
        ...system,
        ...(fieldsType && { fields: { type: nn(fieldsType), resolve: (n: EntryNode) => ({ v: n.entry.fields, chain: n.chain }) } }),
      },
    }));
  }

  // ── Filters and ordering ──
  const where = new Map<string, Map<string, WhereKey>>();
  const fieldsOf = (f: FieldDef): FieldDef[][] =>
    f.type === 'group' ? [f.fields] : f.type === 'global_field' ? [globals.get(f.globalFieldUid)?.schema ?? []] : f.type === 'blocks' ? f.blocks.map(b => b.fields) : [];
  const kind = (f: FieldDef) => (f.type === 'global_field' ? 'group' : f.type);

  // Fields across `lists` (one per block type inside blocks): a uid that's a different
  // kind of field in different block types can't be queried (as in REST).
  function whereInput(name: string, lists: FieldDef[][], root: boolean): GraphQLInputObjectType | null {
    const keys = new Map<string, WhereKey>();
    const self: GraphQLInputObjectType = new GraphQLInputObjectType({
      name,
      fields: () => {
        const out: GraphQLInputFieldConfigMap = {};
        if (root) {
          out.AND = { type: new GraphQLList(nn(self)), description: 'All of these' };
          out.OR = { type: new GraphQLList(nn(self)), description: 'Any of these' };
          out.title = { type: FILTERS.string, description: 'The entry’s title' };
          out.published_at = { type: FILTERS.string, description: 'ISO 8601' };
        }
        for (const [uid, defs] of byUid) {
          if (uid in out) continue;
          const t = filters.get(uid);
          if (t) out[uid] = { type: t, description: describe(defs[0]!) };
        }
        return out;
      },
    });
    if (root) for (const k of ['AND', 'OR']) keys.set(k, { kind: 'logic' });
    if (root) for (const k of ['title', 'published_at']) keys.set(k, { kind: 'filter' });

    const byUid = new Map<string, FieldDef[]>();
    for (const f of lists.flat()) byUid.set(f.uid, [...(byUid.get(f.uid) ?? []), f]);
    const filters = new Map<string, GraphQLInputType>();
    for (const [uid, defs] of byUid) {
      if (keys.has(uid) || defs.some(d => kind(d) !== kind(defs[0]!))) continue;
      const f = defs[0]!;
      let t: GraphQLInputType | null = null;
      switch (f.type) {
        case 'text': case 'multiline': case 'date': case 'select': case 'auto_id': case 'parent_id': case 'child_ids': t = FILTERS.string; break;
        case 'taxonomy': t = FILTERS.taxonomy; break;
        case 'number': t = FILTERS.number; break;
        case 'boolean': t = FILTERS.boolean; break;
        case 'reference': t = FILTERS.id; break;
        case 'group': case 'global_field': case 'blocks': {
          const inner = whereInput(unique(`${name.replace(/Where$/, '')}${pascal(uid)}Where`), defs.flatMap(fieldsOf), false);
          if (inner) { t = inner; keys.set(uid, { kind: 'nested', type: inner.name }); }
          break;
        }
        default: break;   // rich text, assets, tables and diagrams can't be queried
      }
      if (!t) continue;
      filters.set(uid, t);
      if (!keys.has(uid)) keys.set(uid, { kind: 'filter' });
    }
    if (!root && filters.size === 0) return null;
    where.set(name, keys);
    return self;
  }

  // Sortable paths: single values, through single groups (not lists or blocks).
  function orderPaths(fields: FieldDef[], prefix: string): string[] {
    return fields.flatMap(f => {
      if (f.multiple || f.type === 'blocks') return [];
      if (f.type === 'group' || f.type === 'global_field') return orderPaths(fieldsOf(f)[0]!, `${prefix}${f.uid}.`);
      return ['text', 'multiline', 'date', 'select', 'taxonomy', 'number', 'boolean', 'reference'].includes(f.type) ? [`${prefix}${f.uid}`] : [];
    });
  }

  // ── Root fields ──
  const rootNames = new Set(['asset', 'locales', 'defaultLocale', 'taxonomies', 'taxonomy']);
  const query: Record<string, GraphQLFieldConfig<unknown, Context>> = {
    asset: {
      type: AssetType,
      args: { id: { type: nn(GraphQLID) } },
      resolve: async (_s, { id }: { id: string }, ctx) => {
        const a = (await assetsByIds(ctx.repos, [id])).get(id);
        return a ? deliveryAsset(a) : null;
      },
    },
    locales: { type: listOf(LocaleType), resolve: (_s, _a, ctx) => projectLocales(ctx.project).locales },
    defaultLocale: { type: nn(GraphQLString), resolve: (_s, _a, ctx) => projectLocales(ctx.project).defaultLocale },
    taxonomies: {
      type: listOf(TaxonomyType),
      description: 'The project’s taxonomies and their terms',
      resolve: (_s, _a, ctx) => ctx.model.taxonomies,
    },
    taxonomy: {
      type: TaxonomyType,
      description: 'One taxonomy by uid',
      args: { uid: { type: nn(GraphQLString) } },
      resolve: (_s, { uid }: { uid: string }, ctx) => ctx.model.taxonomies.find(t => t.uid === uid) ?? null,
    },
  };

  for (const ct of contentTypes) {
    const type = entryTypes.get(ct.uid)!;
    const base = type.name.replace(/Entry\d*$/, '');
    const resolved = model.resolved.get(ct.uid)!;
    const whereType = whereInput(unique(`${base}Where`), [ct.schema], true)!;
    const used = new Set<string>();
    const orderField = new GraphQLEnumType({
      name: unique(`${base}OrderField`),
      // Enum values can't be true, false or null.
      values: Object.fromEntries(['title', 'published_at', ...orderPaths(ct.schema, '')].map(p => [unique(p.replace(/\./g, '_').replace(/^(true|false|null)$/, '$1_'), used), { value: p }])),
    });
    const orderInput = new GraphQLInputObjectType({
      name: unique(`${base}Order`),
      fields: { field: { type: nn(orderField) }, direction: { type: OrderDirection, defaultValue: 'ASC' } },
    });
    const listType = new GraphQLObjectType<{ items: EntryNode[]; total: () => Promise<number> }>({
      name: unique(`${base}List`),
      fields: {
        items: { type: listOf(type) },
        total: { type: nn(GraphQLInt), description: 'How many entries match, ignoring limit and skip', resolve: l => l.total() },
      },
    });
    const locale = { type: GraphQLString, description: 'e.g. fr-fr; values fall back to the default locale' };
    const strictLocale = { type: GraphQLBoolean, description: 'When true, only return entries directly published in the requested locale (no fallback)' };

    query[unique(camel(ct.uid), rootNames)] = {
      type,
      description: ct.singleton ? `The ${ct.title} singleton entry` : `One ${ct.title} entry`,
      args: { id: { type: ct.singleton ? GraphQLID : nn(GraphQLID) }, locale, strictLocale },
      resolve: async (_s, args: { id?: string | null; locale?: string | null; strictLocale?: boolean | null }, ctx) => {
        const chain = localeChain(ctx, args.locale);
        let doc: PublishedEntryDoc | EntryDoc | null;
        if (args.id) {
          if (!ENTRY_ID_PATTERN.test(args.id)) return null;
          doc = ctx.preview
            ? await ctx.repos.entries.findOne({ contentTypeUid: ct.uid, _id: new ObjectId(args.id), ...notTrashed })
            : await ctx.repos.published.findOne({ environment: ctx.environment, contentTypeUid: ct.uid, entryId: new ObjectId(args.id) });
        } else if (ct.singleton) {
          doc = ctx.preview
            ? await ctx.repos.entries.findOne({ contentTypeUid: ct.uid, ...notTrashed })
            : await ctx.repos.published.findOne({ environment: ctx.environment, contentTypeUid: ct.uid });
        } else {
          return null;
        }
        if (!doc) return null;
        const effectiveChain = ctx.preview
          ? chain
          : resolvePublishedChain((doc as PublishedEntryDoc).publishedLocales, chain, !!args.strictLocale);
        if (!effectiveChain) return null;
        const [entry] = await deliver(ctx, [doc], effectiveChain, ctx.preview);
        return { entry: entry!, chain: effectiveChain };
      },
    };
    query[unique(`${camel(ct.uid)}List`, rootNames)] = {
      type: nn(listType),
      description: `Published ${ct.title} entries`,
      args: {
        where: { type: whereType },
        q: { type: GraphQLString, description: 'Full-text search across title and text fields' },
        order: { type: new GraphQLList(nn(orderInput)), description: 'Up to three; newest first by default' },
        limit: { type: GraphQLInt, defaultValue: 25, description: `At most ${GRAPHQL_LIMITS.maxLimit}` },
        skip: { type: GraphQLInt, defaultValue: 0 },
        locale,
        strictLocale,
      },
      resolve: async (_s, args: { where?: Values | null; q?: string | null; order?: { field: string; direction: 'ASC' | 'DESC' }[] | null; limit: number; skip: number; locale?: string | null; strictLocale?: boolean | null }, ctx) => {
        if (args.limit < 1 || args.limit > GRAPHQL_LIMITS.maxLimit) throw new GraphQLError(`limit must be 1 to ${GRAPHQL_LIMITS.maxLimit}`, { extensions: { code: 'BAD_USER_INPUT' } });
        if (args.skip < 0 || args.skip > GRAPHQL_LIMITS.maxSkip) throw new GraphQLError(`skip must be 0 to ${GRAPHQL_LIMITS.maxSkip}`, { extensions: { code: 'BAD_USER_INPUT' } });
        const chain = localeChain(ctx, args.locale);
        const queryOpts = { preview: ctx.preview, locale: chain[0], defaultLocale: chain[chain.length - 1] };
        let filter, search, sort;
        try {
          filter = buildFilter(args.where ? toRestWhere(args.where, whereType.name, where) : {}, resolved, { ...queryOpts, taxonomies: ctx.model.taxonomyMap });
          search = parseSearchQuery(args.q ?? undefined, resolved, queryOpts);
          sort = parseOrder(args.order?.map(o => `${o.direction === 'DESC' ? '-' : ''}${o.field}`).join(','), resolved, queryOpts);
        } catch (err) {
          userError(err);
        }
        if (ctx.preview) {
          const q = { $and: [{ contentTypeUid: ct.uid, ...notTrashed }, filter, search] };
          const docs = await ctx.repos.entries.find(q).sort(sort).skip(args.skip).limit(args.limit).toArray();
          const entries = await deliver(ctx, docs, chain, true);
          return { items: entries.map(entry => ({ entry, chain })), total: () => ctx.repos.entries.countDocuments(q) };
        }
        const localeVis = publishedLocaleFilter(chain, !!args.strictLocale);
        const q = { $and: [{ environment: ctx.environment, contentTypeUid: ct.uid }, localeVis, filter, search] };
        const docs = await ctx.repos.published.find(q).sort(sort).skip(args.skip).limit(args.limit).toArray();
        const items: EntryNode[] = [];
        for (const doc of docs) {
          const effectiveChain = resolvePublishedChain(doc.publishedLocales, chain, !!args.strictLocale) ?? chain;
          const [entry] = await deliver(ctx, [doc], effectiveChain);
          items.push({ entry: entry!, chain: effectiveChain });
        }
        return { items, total: () => ctx.repos.published.countDocuments(q) };
      },
    };
  }

  return {
    schema: new GraphQLSchema({ query: new GraphQLObjectType({ name: 'Query', fields: query }), types: [...entryTypes.values()] }),
    where,
  };
}

function localeChain(ctx: Context, code: string | null | undefined): string[] {
  try {
    return chainFor(ctx.project, code ? code.toLowerCase() : undefined);
  } catch (err) {
    return userError(err);
  }
}

const OPS: Record<string, string> = {
  eq: '$eq', ne: '$ne', in: '$in', nin: '$nin', lt: '$lt', lte: '$lte', gt: '$gt', gte: '$gte', contains: '$contains', startsWith: '$startsWith', under: '$under', exists: '$exists',
};

// { owner: { name: { eq: 'Ann' } }, OR: [{ price: { lt: 5 } }] } → { 'owner.name': { $eq: 'Ann' }, $or: [{ price: { $lt: 5 } }] }
export function toRestWhere(input: Values, type: string, inputs: Map<string, Map<string, WhereKey>>, prefix = '', out: Values = {}): Values {
  const keys = inputs.get(type)!;
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    const k = keys.get(key)!;
    if (k.kind === 'logic') {
      out[key === 'AND' ? '$and' : '$or'] = asList(value).map(v => toRestWhere(v as Values, type, inputs));
    } else if (k.kind === 'nested') {
      if (value !== null) toRestWhere(value as Values, k.type, inputs, `${prefix}${key}.`, out);
    } else {
      out[`${prefix}${key}`] = value === null ? null : Object.fromEntries(Object.entries(value as Values).map(([op, v]) => [OPS[op]!, v]));
    }
  }
  return out;
}

// ── Running a query ──────────────────────────────────────────────────────────

// Schemas by project, rebuilt when a content type or global field changes.
const cache = new Map<string, { key: string; built: ReturnType<typeof buildSchema> }>();
const MAX_CACHED = 50;

async function projectSchema(repos: ProjectRepos, projectId: string) {
  const [contentTypes, globalFields, taxonomies] = await Promise.all([
    repos.contentTypes.find().toArray(),
    repos.globalFields.find().toArray(),
    repos.taxonomies.find().sort({ name: 1 }).toArray(),
  ]);
  const stamp = (d: { uid: string; version: number; updatedAt: Date }) => `${d.uid}@${d.version}@${d.updatedAt.getTime()}`;
  const key = [...contentTypes.map(stamp).sort(), '|', ...globalFields.map(stamp).sort(), '|', ...taxonomies.map(stamp).sort()].join(',');
  const globalMap = Object.fromEntries(globalFields.map(g => [g.uid, { title: g.title, schema: g.schema }]));
  const taxonomyMap: TaxonomyMap = Object.fromEntries(taxonomies.map(t => [t.uid, { name: t.name, terms: t.terms }]));
  const model: Model = { contentTypes, globalFields, taxonomies, taxonomyMap, resolved: new Map(contentTypes.map(ct => [ct.uid, resolveSchema(ct.schema, globalMap)])) };
  let hit = cache.get(projectId);
  if (hit?.key !== key) {
    hit = { key, built: buildSchema(model) };
    cache.delete(projectId);
    cache.set(projectId, hit);
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
  }
  return { model, ...hit.built };
}

// Depth, number of fields (fragments expanded) and number of root fields. Introspection
// (__schema, __type) isn't counted: it's bounded by the schema.
function checkCost(doc: DocumentNode, operationName: string | null | undefined): string | null {
  const fragments = new Map(doc.definitions.filter(d => d.kind === Kind.FRAGMENT_DEFINITION).map(d => [d.name.value, d.selectionSet]));
  const ops = doc.definitions.filter(d => d.kind === Kind.OPERATION_DEFINITION);
  const op = operationName ? ops.find(o => o.name?.value === operationName) : ops[0];
  if (!op) return null;
  if (op.operation !== 'query') return 'The Delivery API only answers queries';
  let fields = 0;
  let maxDepth = 0;
  const walk = (set: SelectionSetNode, depth: number, seen: Set<string>) => {
    for (const s of set.selections) {
      if (fields > GRAPHQL_LIMITS.maxFields) return;
      if (s.kind === Kind.FIELD) {
        if (s.name.value.startsWith('__')) continue;
        fields++;
        maxDepth = Math.max(maxDepth, depth);
        if (s.selectionSet) walk(s.selectionSet, depth + 1, seen);
      } else if (s.kind === Kind.INLINE_FRAGMENT) {
        walk(s.selectionSet, depth, seen);
      } else {
        const f = fragments.get(s.name.value);
        if (f && !seen.has(s.name.value)) walk(f, depth, new Set([...seen, s.name.value]));
      }
    }
  };
  const roots = op.selectionSet.selections.filter(s => !(s.kind === Kind.FIELD && s.name.value.startsWith('__'))).length;
  if (roots > GRAPHQL_LIMITS.maxRootFields) return `A query can ask for at most ${GRAPHQL_LIMITS.maxRootFields} root fields`;
  walk(op.selectionSet, 1, new Set());
  if (fields > GRAPHQL_LIMITS.maxFields) return `A query can select at most ${GRAPHQL_LIMITS.maxFields} fields`;
  if (maxDepth > GRAPHQL_LIMITS.maxDepth) return `A query can be at most ${GRAPHQL_LIMITS.maxDepth} levels deep`;
  return null;
}

export interface GraphQLRequest {
  query: string;
  variables?: Record<string, unknown> | null;
  operationName?: string | null;
}

// Returns the HTTP status and body: 400 when the query can't run, 200 otherwise (field
// errors are in `errors`, next to the `data` that could be read).
export async function runGraphQL(projectId: ObjectId, environment: string, request: GraphQLRequest, opts: { preview?: boolean } = {}): Promise<{ status: number; body: object }> {
  const fail = (message: string) => ({ status: 400, body: { errors: [{ message }] } });
  if (request.query.length > GRAPHQL_LIMITS.maxQueryLength) return fail(`A query can be at most ${GRAPHQL_LIMITS.maxQueryLength} characters`);
  const project = await collections().projects.findOne({ _id: projectId });
  if (!project) return { status: 404, body: { errors: [{ message: 'Project not found' }] } };
  const repos = forProject(projectId);
  const { model, schema } = await projectSchema(repos, projectId.toHexString());

  let document: DocumentNode;
  try {
    document = parse(request.query, { maxTokens: GRAPHQL_LIMITS.maxTokens });
  } catch (err) {
    if (err instanceof GraphQLError) return { status: 400, body: { errors: [err.toJSON()] } };
    throw err;
  }
  const invalid = validate(schema, document, specifiedRules);
  if (invalid.length) return { status: 400, body: { errors: invalid.map(e => e.toJSON()) } };
  const tooBig = checkCost(document, request.operationName);
  if (tooBig) return fail(tooBig);

  const base = { repos, environment, preview: !!opts.preview, project, model };
  const result = await execute({
    schema, document, variableValues: request.variables ?? undefined, operationName: request.operationName ?? undefined,
    contextValue: { ...base, load: entryLoader(base) } satisfies Context,
  });
  if (result.errors?.length && result.data === undefined) return { status: 400, body: { errors: result.errors.map(e => e.toJSON()) } };
  const errors = result.errors?.map(e => {
    // Only our own messages reach clients; anything unexpected is logged.
    if (!e.originalError || e.originalError instanceof GraphQLError) return e.toJSON();
    console.error('[graphql]', e.originalError);
    return { message: 'Internal server error', path: e.path };
  });
  return { status: 200, body: { data: result.data, ...(errors?.length && { errors }) } };
}