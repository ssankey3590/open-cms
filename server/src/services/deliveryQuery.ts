// The Delivery API's query language (docs/design.md §8). Clients send JSON such as
//   { "status": "open", "budget": { "$gte": 1000 }, "$or": [{ "title": { "$contains": "plan" } }, …] }
// It is never passed to MongoDB: every key is checked against the content type's
// schema, every operator against an allowlist, every value against the field's type,
// and the Mongo filter is built here. There is no regex operator: $contains and
// $startsWith match literal text, so a client can't run an expensive pattern.
import type { Document, Sort } from 'mongodb';
import {
  DELIVERY_SEARCH_MAX_LENGTH,
  LOCALE_CODE,
  parseFieldProjection,
  termSubtreeUids,
  validateFieldProjection,
  type FieldDef,
  type FieldProjection,
  type TaxonomyMap,
} from '@opencms/shared';

export class QueryError extends Error {}

export const QUERY_LIMITS = { maxConditions: 50, maxDepth: 4, maxInValues: 100, maxText: 200, maxJson: 4000 } as const;

const COMPARISON = ['$eq', '$ne', '$lt', '$lte', '$gt', '$gte'] as const;
const OPERATORS = [...COMPARISON, '$in', '$nin', '$exists', '$contains', '$startsWith', '$under'] as const;
type Operator = (typeof OPERATORS)[number];

type Primitive = string | number | boolean | null;
type ValueKind = 'string' | 'number' | 'boolean';

interface Target { key: string; localizedKey?: string; kind: ValueKind; label: string; taxonomy?: string }

export interface DeliveryQueryOptions {
  preview?: boolean;
  taxonomies?: TaxonomyMap;
  locale?: string;
  defaultLocale?: string;
}

function nonDefaultLocale(opts: Pick<DeliveryQueryOptions, 'locale' | 'defaultLocale'>): string | undefined {
  if (!opts.locale || !opts.defaultLocale || opts.locale === opts.defaultLocale) return undefined;
  const code = opts.locale.toLowerCase();
  if (!LOCALE_CODE.test(code)) throw new QueryError(`"${opts.locale}" isn't a valid locale code`);
  return code;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function kindOf(f: FieldDef): ValueKind | null {
  switch (f.type) {
    case 'number': return 'number';
    case 'boolean': return 'boolean';
    case 'text': case 'multiline': case 'select': case 'taxonomy': case 'date': case 'reference': return 'string';
    case 'auto_id': case 'parent_id': case 'child_ids': return 'string';   // Child IDs match when one of them does
    default: return null;   // groups and blocks aren't comparable
  }
}

// A queryable path: `title`, or a field path through groups and modular blocks (into
// lists too: a list matches when any item does). `forSort` refuses paths through lists.
// Inside blocks, a uid must mean the same type of field in every block type that has it.
export function resolvePath(path: string, schema: FieldDef[], forSort = false, opts: DeliveryQueryOptions = {}): Target {
  const loc = nonDefaultLocale(opts);
  if (path === 'title') {
    const titleField = schema.find(f => f.uid === 'title');
    if (loc && titleField?.localized) {
      return { key: 'fields.title', localizedKey: `translations.${loc}.title`, kind: 'string', label: path };
    }
    return { key: 'title', kind: 'string', label: path };
  }
  if (path === 'updated_at') return { key: 'updatedAt', kind: 'string', label: path };
  if (path === 'published_at') return { key: opts.preview ? 'updatedAt' : 'publishedAt', kind: 'string', label: path };
  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/.test(path)) throw new QueryError(`"${path}" isn't a field path`);
  const parts = path.split('.');
  let candidates: FieldDef[][] = [schema];   // one list per block type when inside blocks
  let field: FieldDef | undefined;
  for (const part of parts) {
    if (field && field.type !== 'group' && field.type !== 'blocks') throw new QueryError(`"${path}" goes inside a field that has no subfields`);
    const found = candidates.map(fs => fs.find(f => f.uid === part)).filter((f): f is FieldDef => !!f);
    field = found[0];
    if (!field) throw new QueryError(`There's no field "${path}"`);
    if (found.some(f => f.type !== field!.type)) throw new QueryError(`"${path}" is a different kind of field in different block types`);
    if (forSort && (field.multiple || field.type === 'blocks')) throw new QueryError(`Can't sort by "${path}": it holds a list`);
    candidates = found.flatMap(f => (f.type === 'group' ? [f.fields] : f.type === 'blocks' ? f.blocks.map(b => b.fields) : []));
  }
  const kind = kindOf(field!);
  if (!kind && field!.type === 'rich_text') throw new QueryError(`"${path}" is rich text, which can't be queried`);
  if (!kind && field!.type === 'table') throw new QueryError(`"${path}" is a table, which can't be queried`);
  if (!kind && field!.type === 'diagram') throw new QueryError(`"${path}" is a diagram, which can't be queried`);
  if (!kind) throw new QueryError(`"${path}" is a ${field!.type === 'blocks' ? 'blocks field' : 'group'}; query one of its fields`);
  const localizedKey = loc && parts.length === 1 && field!.localized ? `translations.${loc}.${path}` : undefined;
  return { key: `fields.${path}`, ...(localizedKey && { localizedKey }), kind, label: path, ...(field!.type === 'taxonomy' && { taxonomy: field!.taxonomy }) };
}

function checkValue(v: unknown, t: Target, op: string): Primitive {
  if (v === null && (op === '$eq' || op === '$ne')) return null;
  if (typeof v !== t.kind) throw new QueryError(`"${t.label}" ${op} needs a ${t.kind}`);
  if (typeof v === 'string' && v.length > QUERY_LIMITS.maxText) throw new QueryError(`Values can be at most ${QUERY_LIMITS.maxText} characters`);
  if (typeof v === 'number' && !Number.isFinite(v)) throw new QueryError(`"${t.label}" ${op} needs a finite number`);
  return v as Primitive;
}

function conditionOnKey(key: string, t: Target, spec: unknown, taxonomies: TaxonomyMap): Document {
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) return { [key]: checkValue(spec, t, '$eq') };

  const out: Document = {};
  for (const [op, v] of Object.entries(spec)) {
    if (!(OPERATORS as readonly string[]).includes(op)) throw new QueryError(`Unknown operator "${op}" (use ${OPERATORS.join(' ')})`);
    switch (op as Operator) {
      case '$in': case '$nin':
        if (!Array.isArray(v) || v.length > QUERY_LIMITS.maxInValues) throw new QueryError(`${op} needs a list of at most ${QUERY_LIMITS.maxInValues} values`);
        out[op] = v.map(x => checkValue(x, t, op));
        break;
      case '$under': {
        if (!t.taxonomy) throw new QueryError('$under only works on taxonomy fields');
        const termUid = checkValue(v, t, op) as string;
        const terms = taxonomies[t.taxonomy]?.terms ?? [];
        out.$in = termSubtreeUids(terms, termUid);
        break;
      }
      case '$exists':
        if (typeof v !== 'boolean') throw new QueryError('$exists needs true or false');
        // Empty text counts as not filled in, as in the editor.
        Object.assign(out, v ? { $exists: true, $nin: [null, ''] } : {});
        if (!v) return { $or: [{ [key]: { $exists: false } }, { [key]: { $in: [null, ''] } }] };
        break;
      case '$contains': case '$startsWith': {
        if (t.kind !== 'string') throw new QueryError(`${op} only works on text`);
        const text = checkValue(v, t, op) as string;
        out.$regex = op === '$contains' ? escapeRegex(text) : `^${escapeRegex(text)}`;
        out.$options = 'i';
        break;
      }
      default:
        out[op] = checkValue(v, t, op);
    }
  }
  if (Object.keys(out).length === 0) throw new QueryError(`Give "${t.label}" a value or an operator`);
  return { [key]: out };
}

function condition(t: Target, spec: unknown, taxonomies: TaxonomyMap): Document {
  if (!t.localizedKey) return conditionOnKey(t.key, t, spec, taxonomies);
  const loc = t.localizedKey;
  return {
    $or: [
      { $and: [{ [loc]: { $exists: true, $nin: [null, ''] } }, conditionOnKey(loc, t, spec, taxonomies)] },
      { $and: [{ $or: [{ [loc]: { $exists: false } }, { [loc]: { $in: [null, ''] } }] }, conditionOnKey(t.key, t, spec, taxonomies)] },
    ],
  };
}

export function buildFilter(where: unknown, schema: FieldDef[], opts: DeliveryQueryOptions = {}): Document {
  let count = 0;
  const walk = (node: unknown, depth: number): Document => {
    if (depth > QUERY_LIMITS.maxDepth) throw new QueryError(`$and / $or can be nested at most ${QUERY_LIMITS.maxDepth} deep`);
    if (node === null || typeof node !== 'object' || Array.isArray(node)) throw new QueryError('A query is a JSON object');
    const parts: Document[] = [];
    for (const [key, value] of Object.entries(node)) {
      if (++count > QUERY_LIMITS.maxConditions) throw new QueryError(`A query can have at most ${QUERY_LIMITS.maxConditions} conditions`);
      if (key === '$and' || key === '$or') {
        if (!Array.isArray(value) || value.length === 0) throw new QueryError(`${key} needs a non-empty list of queries`);
        parts.push({ [key]: value.map(v => walk(v, depth + 1)) });
      } else {
        parts.push(condition(resolvePath(key, schema, false, opts), value, opts.taxonomies ?? {}));
      }
    }
    return parts.length === 1 ? parts[0]! : { $and: parts };
  };
  return Object.keys(where as object).length ? walk(where, 1) : {};
}

// `where` as sent in the query string.
export function parseWhere(raw: string | undefined, schema: FieldDef[], opts: DeliveryQueryOptions = {}): Document {
  if (!raw) return {};
  if (raw.length > QUERY_LIMITS.maxJson) throw new QueryError(`The query can be at most ${QUERY_LIMITS.maxJson} characters`);
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new QueryError('`where` must be JSON'); }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new QueryError('A query is a JSON object');
  return buildFilter(parsed, schema, opts);
}

// `order=-published_at,title`: up to three keys, "-" for descending.
export function parseOrder(raw: string | undefined, schema: FieldDef[], opts: DeliveryQueryOptions = {}): Sort {
  const keys = (raw || (opts.preview ? '-updated_at' : '-published_at')).split(',').map(s => s.trim()).filter(Boolean);
  if (keys.length > 3) throw new QueryError('Order by at most three fields');
  const sort: Record<string, 1 | -1> = {};
  for (const k of keys) {
    const desc = k.startsWith('-');
    const dir = desc ? -1 : 1;
    const t = resolvePath(desc ? k.slice(1) : k, schema, true, opts);
    if (t.localizedKey) sort[t.localizedKey] = dir;
    sort[t.key] = dir;
  }
  sort._id = 1;   // a stable order for paging
  return sort;
}

function collectTextPaths(fields: FieldDef[], prefix = '', out: string[] = []): string[] {
  for (const f of fields) {
    const path = prefix ? `${prefix}.${f.uid}` : f.uid;
    if (f.type === 'text' || f.type === 'multiline' || f.type === 'select' || f.type === 'auto_id' || f.type === 'parent_id' || f.type === 'child_ids') {
      out.push(`fields.${path}`);
    } else if (f.type === 'group') {
      collectTextPaths(f.fields, path, out);
    } else if (f.type === 'blocks') {
      for (const b of f.blocks) collectTextPaths(b.fields, path, out);
    }
  }
  return out;
}

// Full-text search (?q=): literal case-insensitive match against `title`, indexed `search.text`,
// and (for published entries that predate `search`) direct text/multiline field paths.
export function parseSearchQuery(raw: string | undefined, schema: FieldDef[], opts: { preview?: boolean } = {}): Document {
  if (!raw) return {};
  const q = raw.trim();
  if (!q) return {};
  if (q.length > DELIVERY_SEARCH_MAX_LENGTH) {
    throw new QueryError(`Search query can be at most ${DELIVERY_SEARCH_MAX_LENGTH} characters`);
  }
  const pattern = { $regex: escapeRegex(q.normalize('NFC')), $options: 'i' };
  const clauses: Document[] = [{ title: pattern }, { 'search.text': pattern }];
  if (!opts.preview) {
    const seen = new Set<string>();
    for (const key of collectTextPaths(schema)) {
      if (seen.has(key)) continue;
      seen.add(key);
      clauses.push({ [key]: pattern });
    }
  }
  return { $or: clauses };
}

// REST field projection (?only=a,b or ?except=a,b), validated against the content type schema.
export function parseProjection(only: string | undefined, except: string | undefined, schema: FieldDef[]): FieldProjection {
  const { projection, error } = parseFieldProjection(only, except);
  if (error) throw new QueryError(error);
  const schemaError = validateFieldProjection(projection, schema);
  if (schemaError) throw new QueryError(schemaError);
  return projection;
}