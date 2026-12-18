// `include` for the Delivery API: replaces reference ids in the response with the
// linked entries, as published in the same environment (an entry that isn't published
// there becomes null, or is left out of a list). Paths go through groups and across
// references: `author`, `sections.owner`, `author.company` (the author's company
// reference), up to MAX_HOPS references deep.
import { ObjectId } from 'mongodb';
import { ENTRY_ID_PATTERN, blockFields, localizedValues, resolveSchema, type FieldDef } from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import { QueryError } from './deliveryQuery';
import { notTrashed } from './entries';
import { deliveryEntry, draftDeliveryEntry } from './publishing';
import { loadGlobalFieldMap } from './schemas';
import { expandAssets } from './assets';

export const MAX_HOPS = 3;
const MAX_PATHS = 10;
const MAX_IDS_PER_STEP = 1000;

type Fields = Record<string, unknown>;
type Delivered = ReturnType<typeof deliveryEntry> | ReturnType<typeof draftDeliveryEntry>;

const isObject = (v: unknown): v is Fields => !!v && typeof v === 'object' && !Array.isArray(v);
const asList = (v: unknown) => (Array.isArray(v) ? v : [v]);

export function parseInclude(raw: string | undefined): string[][] {
  if (!raw) return [];
  const paths = raw.split(',').map(s => s.trim()).filter(Boolean);
  if (paths.length > MAX_PATHS) throw new QueryError(`Include at most ${MAX_PATHS} paths`);
  return paths.map(p => {
    if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/.test(p)) throw new QueryError(`"${p}" isn't a field path`);
    return p.split('.');
  });
}

// Resolves `paths` in the `fields` of the given entries, in place (the objects are
// response copies, never database documents).
// `chain`: the response's locale fallback chain; linked entries are given in that locale too.
export async function resolveIncludes(repos: ProjectRepos, environment: string, schema: FieldDef[], fields: Fields[], paths: string[][], chain?: string[], opts: { preview?: boolean } = {}) {
  if (paths.length === 0 || fields.length === 0) return;
  const schemas = new Map<string, FieldDef[]>();
  const globals = await loadGlobalFieldMap(repos);
  const schemaOf = async (uid: string) => {
    if (!schemas.has(uid)) {
      const ct = await repos.contentTypes.findOne({ uid });
      schemas.set(uid, ct ? resolveSchema(ct.schema, globals) : []);
    }
    return schemas.get(uid)!;
  };

  const step = async (objs: Fields[], defs: FieldDef[], parts: string[], hops: number, path: string): Promise<void> => {
    const [part, ...rest] = parts;
    const field = defs.find(f => f.uid === part);
    const here = path ? `${path}.${part}` : part!;
    if (!field) throw new QueryError(`Can't include "${here}": there's no such field`);

    if (field.type === 'group' || field.type === 'blocks') {
      if (rest.length === 0) throw new QueryError(`Can't include "${here}": it's a ${field.type === 'group' ? 'group' : 'blocks field'}, not a reference`);
      const inner = field.type === 'group' ? field.fields : blockFields(field);
      return step(objs.flatMap(o => asList(o[part!]).filter(isObject)), inner, rest, hops, here);
    }
    if (field.type !== 'reference') throw new QueryError(`Can't include "${here}": it isn't a reference`);
    if (hops >= MAX_HOPS) throw new QueryError(`Includes can follow at most ${MAX_HOPS} references`);

    // Already-resolved values (two paths through the same reference) are kept as they are.
    const idOf = (v: unknown) => (typeof v === 'string' && ENTRY_ID_PATTERN.test(v) ? v : isObject(v) && typeof v.id === 'string' ? v.id : null);
    const ids = [...new Set(objs.flatMap(o => asList(o[part!]).map(idOf).filter((v): v is string => !!v)))];
    if (ids.length > MAX_IDS_PER_STEP) throw new QueryError(`"${here}" links to too many entries to include`);
    const byId = new Map<string, Delivered>();
    if (opts.preview) {
      const docs = ids.length
        ? await repos.entries.find({ _id: { $in: ids.map(id => new ObjectId(id)) }, contentTypeUid: { $in: field.refTo }, ...notTrashed }).toArray()
        : [];
      for (const d of docs) {
        const values = chain && chain.length > 1 ? localizedValues(await schemaOf(d.contentTypeUid), d.fields, d.translations, chain) : d.fields;
        byId.set(d._id.toHexString(), { ...draftDeliveryEntry(d), fields: structuredClone(values) });
      }
    } else {
      const docs = ids.length
        ? await repos.published.find({ environment, entryId: { $in: ids.map(id => new ObjectId(id)) }, contentTypeUid: { $in: field.refTo } }).toArray()
        : [];
      for (const d of docs) {
        const values = chain && chain.length > 1 ? localizedValues(await schemaOf(d.contentTypeUid), d.fields, d.translations, chain) : d.fields;
        byId.set(d.entryId.toHexString(), { ...deliveryEntry(d), fields: structuredClone(values) });
      }
    }

    for (const o of objs) {
      const resolve = (v: unknown) => (isObject(v) ? v : byId.get(idOf(v) ?? '') ?? null);
      o[part!] = field.multiple ? asList(o[part!]).map(resolve).filter(Boolean) : resolve(o[part!]);
    }

    // Linked entries come with their assets expanded, like the entries asked for.
    const linkedAll = [...byId.values()];
    for (const uid of new Set(linkedAll.map(e => e.contentType))) {
      await expandAssets(repos, await schemaOf(uid), linkedAll.filter(e => e.contentType === uid).map(e => e.fields));
    }

    if (rest.length) {
      const linked = [...byId.values()];
      for (const uid of new Set(linked.map(e => e.contentType))) {
        await step(linked.filter(e => e.contentType === uid).map(e => e.fields), await schemaOf(uid), rest, hops + 1, here);
      }
    }
  };

  for (const parts of paths) await step(fields, schema, parts, 0, '');
}