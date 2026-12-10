// Block groups (docs/design.md §4 "Block groups"): a set of block options (block types,
// such as Text, Image, Table, Diagram) saved once and offered by many modular blocks
// fields: the steps of one content type (a group owned by that content type) or the
// content types of the whole project. A blocks field that uses one names the group and
// the version it was given (`group` on BlocksField); its block types start with a copy of
// that version's options (marked `fromGroup`), which the server puts in on every save, and
// may go on with options of its own. So everything that reads schemas sees an ordinary
// blocks field. Saving a group makes a new version and changes no content type: owners
// pick the fields to update, through ordinary content type saves, with the version's
// field moves taking their values along (reusableBlockMoves, which works on any chain).
import { validateSchema, type BlockDef, type BlockGroupRef, type BlocksField, type FieldDef, type GlobalFieldMap, type SchemaIssue } from './fields';

// One version of a block group: its options. `contentType`: the content type that owns the
// group (only its fields may use it); not versioned, the group's current owner.
export interface BlockGroupVersion { blocks: BlockDef[]; contentType?: string }
// Versions by `uid@version` (blockGroupVersionKey).
export type BlockGroupVersions = Record<string, BlockGroupVersion>;

export const BLOCK_GROUP_LIMITS = { maxDescription: 500 } as const;

// The builder edits a group's options as the block types of one modular blocks field with this uid.
export const BLOCK_GROUP_FIELD = 'blocks';

export const blockGroupVersionKey = (r: BlockGroupRef) => `${r.uid}@${r.version}`;

type Obj = Record<string, unknown>;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isRef = (v: unknown): v is BlockGroupRef => isObj(v) && typeof v.uid === 'string' && Number.isInteger(v.version) && (v.version as number) > 0;
const unmarked = (b: unknown) => {
  if (!isObj(b) || !('fromGroup' in b)) return b;
  const out = { ...b };
  delete out.fromGroup;
  return out;
};

// A group's options, checked as the block types of a top-level blocks field (paths from
// the options: [1, 'uid'] is the second option's uid). Marks sent along are dropped.
export function validateBlockGroup(blocks: unknown, opts: { contentTypes?: string[]; globalFields?: GlobalFieldMap } = {}): { blocks: BlockDef[] | null; issues: SchemaIssue[] } {
  const sent = Array.isArray(blocks) ? blocks.map(unmarked) : blocks;
  const result = validateSchema([{ uid: BLOCK_GROUP_FIELD, displayName: 'Block options', type: 'blocks', blocks: sent }], opts);
  const issues = result.issues.map(i => ({
    path: i.path[0] === 0 && i.path[1] === 'blocks' ? i.path.slice(2) : [],
    message: i.message,
  }));
  return result.schema ? { blocks: (result.schema[0] as BlocksField).blocks, issues: [] } : { blocks: null, issues };
}

// Rewrites every blocks field of a schema (at the top, in groups) with `fn`. Works on
// unchecked input: anything that isn't such a field is left as it is.
function mapBlocksFields<T>(schema: T, fn: (field: Obj) => Obj): T {
  if (!Array.isArray(schema)) return schema;
  return schema.map(f => {
    if (!isObj(f)) return f;
    if (f.type === 'group') return { ...f, fields: mapBlocksFields(f.fields, fn) };
    if (f.type === 'blocks' && Array.isArray(f.blocks)) return fn(f);
    return f;
  }) as T;
}

// The versions of block groups a schema asks for, once each (unchecked input too, so the
// server can load them before checking the schema).
export function blockGroupRefs(schema: unknown): BlockGroupRef[] {
  const out = new Map<string, BlockGroupRef>();
  mapBlocksFields(schema, f => {
    if (isRef(f.group)) out.set(blockGroupVersionKey(f.group), { uid: f.group.uid, version: f.group.version });
    return f;
  });
  return [...out.values()];
}

// Blocks fields that use a group get that version's options first, marked, whatever the
// save sent for them, then their own. A field without a group keeps every block type as
// its own (detaching keeps the options). Unknown versions are left as sent
// (blockGroupIssues reports them).
export function withBlockGroups<T>(schema: T, versions: BlockGroupVersions): T {
  return mapBlocksFields(schema, f => {
    const blocks = f.blocks as unknown[];
    if (!isRef(f.group)) return blocks.some(b => isObj(b) && 'fromGroup' in b) ? { ...f, blocks: blocks.map(unmarked) } : f;
    const v = versions[blockGroupVersionKey(f.group)];
    if (!v) return f;
    const own = blocks.filter(b => !(isObj(b) && b.fromGroup));
    return { ...f, blocks: [...v.blocks.map(b => ({ ...clone(b), fromGroup: true })), ...own] };
  });
}

// Blocks fields that ask for a version of a group there's none of, use a group another
// content type owns (`contentType`: the content type being saved), or use the team's sections.
export function blockGroupIssues(schema: FieldDef[], versions: BlockGroupVersions, contentType: string | undefined): SchemaIssue[] {
  const issues: SchemaIssue[] = [];
  const walk = (fields: FieldDef[], path: (string | number)[]) => fields.forEach((f, i) => {
    if (f.type === 'group') walk(f.fields, [...path, i, 'fields']);
    if (f.type !== 'blocks' || !f.group) return;
    const at = [...path, i, 'group'];
    const v = versions[blockGroupVersionKey(f.group)];
    if (f.library) issues.push({ path: at, message: 'A field that uses the team’s sections can’t use a block group' });
    else if (!v) issues.push({ path: at, message: `There’s no version ${f.group.version} of the block group "${f.group.uid}"` });
    else if (v.contentType && v.contentType !== contentType) issues.push({ path: at, message: `The block group "${f.group.uid}" belongs to another content type` });
  });
  walk(schema, []);
  return issues;
}

// Where a schema uses block groups: the chain of uids to each blocks field (through
// groups), its name there ("Details › Sections") and the names of its own options.
export interface BlockGroupUse { uid: string; version: number; chain: string[]; label: string; localBlocks: string[] }

export function blockGroupUses(schema: FieldDef[]): BlockGroupUse[] {
  const out: BlockGroupUse[] = [];
  const walk = (fields: FieldDef[], chain: string[], names: string[]) => fields.forEach(f => {
    if (f.type === 'group') walk(f.fields, [...chain, f.uid], [...names, f.displayName]);
    if (f.type !== 'blocks' || !f.group) return;
    out.push({
      uid: f.group.uid, version: f.group.version, chain: [...chain, f.uid], label: [...names, f.displayName].join(' › '),
      localBlocks: f.blocks.filter(b => !b.fromGroup).map(b => b.displayName),
    });
  });
  walk(schema, [], []);
  return out;
}

const sameChain = (a: string[], b: string[]) => a.length === b.length && a.every((u, i) => u === b[i]);

// The schema with the uses of group `uid` at `version` (its options, the fields' own kept):
// all of them, or those at `chains` (the blocks fields' uid chains).
export function upgradeBlockGroup(schema: FieldDef[], uid: string, version: number, def: BlockGroupVersion, chains?: string[][]): FieldDef[] {
  const walk = (fields: FieldDef[], chain: string[]): FieldDef[] => fields.map(f => {
    if (f.type === 'group') return { ...f, fields: walk(f.fields, [...chain, f.uid]) };
    if (f.type !== 'blocks' || f.group?.uid !== uid) return f;
    if (chains && !chains.some(c => sameChain(c, [...chain, f.uid]))) return f;
    return withBlockGroups([{ ...f, group: { uid, version } }], { [blockGroupVersionKey({ uid, version })]: def })[0]!;
  });
  return walk(schema, []);
}

// The uses a save moves to another version of the same group, in place (the shape
// reusableBlockMoves takes, with the blocks field's chain).
export interface BlockGroupUpgrade { uid: string; chain: string[]; from: number; to: number }

export function blockGroupUpgrades(before: FieldDef[], after: FieldDef[]): BlockGroupUpgrade[] {
  const old = new Map(blockGroupUses(before).map(u => [u.chain.join('/'), u]));
  return blockGroupUses(after).flatMap(u => {
    const was = old.get(u.chain.join('/'));
    return was && was.uid === u.uid && was.version !== u.version ? [{ uid: u.uid, chain: u.chain, from: was.version, to: u.version }] : [];
  });
}

// The schema copied into another content type (`contentType`): fields using a group that
// another content type owns keep its options as their own (applied after withBlockGroups).
export function withoutForeignGroups(schema: FieldDef[], versions: BlockGroupVersions, contentType: string): FieldDef[] {
  return schema.map(f => {
    if (f.type === 'group') return { ...f, fields: withoutForeignGroups(f.fields, versions, contentType) };
    if (f.type !== 'blocks' || !f.group) return f;
    const owner = versions[blockGroupVersionKey(f.group)]?.contentType;
    return owner && owner !== contentType ? detachBlockGroup(f) : f;
  });
}

// ── In the builder ───────────────────────────────────────────────────────────

// The field using the group's version: its options first, then the field's own block
// types whose uid isn't one of the group's.
export function linkBlockGroup(field: BlocksField, def: { uid: string; version: number; blocks: BlockDef[] }): BlocksField {
  const taken = new Set(def.blocks.map(b => b.uid));
  const own = field.blocks.filter(b => !b.fromGroup && !taken.has(b.uid));
  return { ...field, group: { uid: def.uid, version: def.version }, blocks: [...def.blocks.map(b => ({ ...clone(b), fromGroup: true })), ...own] };
}

// The field without its group: every option is its own from now on.
export function detachBlockGroup(field: BlocksField): BlocksField {
  const out: BlocksField = { ...field, blocks: field.blocks.map(b => unmarked(b) as BlockDef) };
  delete out.group;
  return out;
}
