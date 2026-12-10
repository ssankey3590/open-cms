// Reusable blocks (docs/design.md §4 "Reusable blocks"): block types defined once for the
// project, such as a media panel, that the modular blocks fields of many content types
// offer. A content type's block type names the block and the version it was given
// (`source` on BlockDef) and holds a copy of that version's fields, which the server puts
// in on every save, so everything that reads schemas (validation, templates, delivery,
// GraphQL, types) sees an ordinary block type. Saving a reusable block makes a new
// version and changes no content type: owners update the content types they choose,
// through an ordinary content type save that moves the use to the new version, with the
// version's field moves taking their values along.
import {
  blockTitleProblem, validateSchema,
  type BlockDef, type BlockSource, type FieldDef, type SchemaIssue,
} from './fields';
import { fieldAtChain, type FieldMove } from './fieldMoves';

// One version of a reusable block: what a block type that uses it holds.
export interface ReusableBlockVersion { fields: FieldDef[]; titleField?: string }
// Versions by `uid@version` (versionKey).
export type ReusableBlockVersions = Record<string, ReusableBlockVersion>;

export const REUSABLE_BLOCK_LIMITS = { maxDescription: 500 } as const;

export const versionKey = (s: BlockSource) => `${s.uid}@${s.version}`;

// A reusable block's fields (paths from its field list, as validateSchema gives them) and
// its title field (path ['titleField']), which labels each block of it.
export function validateReusableBlock(fields: unknown, titleField: string | undefined, opts: { contentTypes?: string[] } = {}): { fields: FieldDef[] | null; issues: SchemaIssue[] } {
  const result = validateSchema(fields, { isBlock: true, ...opts });
  if (!result.schema) return { fields: null, issues: result.issues };
  const problem = titleField === undefined ? null : blockTitleProblem(result.schema, titleField);
  if (problem) return { fields: null, issues: [{ path: ['titleField'], message: problem }] };
  return { fields: result.schema, issues: [] };
}

// ── Walking schemas ──────────────────────────────────────────────────────────

type Obj = Record<string, unknown>;
// Schemas are plain JSON.
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isSource = (v: unknown): v is BlockSource => isObj(v) && typeof v.uid === 'string' && Number.isInteger(v.version) && (v.version as number) > 0;

// Rewrites every block type of every blocks field (at the top, in groups) with `fn`.
// Works on unchecked input: anything that isn't such a field is left as it is.
function mapBlockTypes<T>(schema: T, fn: (block: Obj) => Obj): T {
  if (!Array.isArray(schema)) return schema;
  return schema.map(f => {
    if (!isObj(f)) return f;
    if (f.type === 'group') return { ...f, fields: mapBlockTypes(f.fields, fn) };
    if (f.type === 'blocks' && Array.isArray(f.blocks)) return { ...f, blocks: f.blocks.map(b => (isObj(b) ? fn(b) : b)) };
    return f;
  }) as T;
}

// The versions of reusable blocks a schema asks for, once each (unchecked input too, so
// the server can load them before checking the schema).
export function blockSources(schema: unknown): BlockSource[] {
  const out = new Map<string, BlockSource>();
  mapBlockTypes(schema, b => {
    if (isSource(b.source)) out.set(versionKey(b.source), { uid: b.source.uid, version: b.source.version });
    return b;
  });
  return [...out.values()];
}

// The block types that use a reusable block get that version's fields and title field,
// whatever the save sent: a content type can't change them on its own. Unknown versions
// are left as sent (reusableBlockIssues reports them).
export function withReusableBlocks<T>(schema: T, versions: ReusableBlockVersions): T {
  return mapBlockTypes(schema, b => {
    const v = isSource(b.source) ? versions[versionKey(b.source)] : undefined;
    if (!v) return b;
    const out: Obj = { ...b, fields: clone(v.fields) };
    if (v.titleField !== undefined) out.titleField = v.titleField;
    else delete out.titleField;
    return out;
  });
}

// Block types that ask for a version of a reusable block there's none of.
export function reusableBlockIssues(schema: FieldDef[], versions: ReusableBlockVersions): SchemaIssue[] {
  const issues: SchemaIssue[] = [];
  const walk = (fields: FieldDef[], path: (string | number)[]) => fields.forEach((f, i) => {
    if (f.type === 'group') walk(f.fields, [...path, i, 'fields']);
    if (f.type !== 'blocks') return;
    f.blocks.forEach((b, bi) => {
      if (b.source && !versions[versionKey(b.source)]) {
        issues.push({ path: [...path, i, 'blocks', bi, 'source'], message: `There’s no version ${b.source.version} of the reusable block "${b.source.uid}"` });
      }
    });
  });
  walk(schema, []);
  return issues;
}

// Where a schema uses reusable blocks: the chain of uids to each block type (through
// groups, the blocks field, the block type) and its name there ("Body › Media").
// `inGroup`: the block type is one of a block group's options (blockGroups.ts), so its
// version follows the group's, not the content type's own updates.
export interface ReusableBlockUse { uid: string; version: number; chain: string[]; label: string; inGroup?: boolean }

export function reusableBlockUses(schema: FieldDef[]): ReusableBlockUse[] {
  const out: ReusableBlockUse[] = [];
  const walk = (fields: FieldDef[], chain: string[], names: string[]) => fields.forEach(f => {
    if (f.type === 'group') walk(f.fields, [...chain, f.uid], [...names, f.displayName]);
    if (f.type !== 'blocks') return;
    for (const b of f.blocks) {
      if (b.source) {
        out.push({
          uid: b.source.uid, version: b.source.version, chain: [...chain, f.uid, b.uid], label: [...names, f.displayName, b.displayName].join(' › '),
          ...(b.fromGroup && { inGroup: true }),
        });
      }
    }
  });
  walk(schema, [], []);
  return out;
}

// The schema with every use of reusable block `uid` at `version` (its fields and title field).
export function upgradeReusableBlock(schema: FieldDef[], uid: string, version: number, def: ReusableBlockVersion): FieldDef[] {
  return mapBlockTypes(schema, b => (isSource(b.source) && b.source.uid === uid
    ? withReusableBlocks([{ type: 'blocks', blocks: [{ ...b, source: { uid, version } }] }], { [versionKey({ uid, version })]: def })[0]!.blocks[0]!
    : b));
}

// The uses a save moves to another version of the same reusable block, in place.
export interface ReusableBlockUpgrade { uid: string; chain: string[]; from: number; to: number }

export function reusableBlockUpgrades(before: FieldDef[], after: FieldDef[]): ReusableBlockUpgrade[] {
  const old = new Map(reusableBlockUses(before).map(u => [u.chain.join('/'), u]));
  return reusableBlockUses(after).flatMap(u => {
    const was = old.get(u.chain.join('/'));
    return was && was.uid === u.uid && was.version !== u.version ? [{ uid: u.uid, chain: u.chain, from: was.version, to: u.version }] : [];
  });
}

// ── Moves ────────────────────────────────────────────────────────────────────

const startsWith = (chain: string[], prefix: string[]) => prefix.length <= chain.length && prefix.every((u, i) => chain[i] === u);
const same = (a: string[], b: string[]) => a.length === b.length && startsWith(a, b);
// The move whose end (`key`) is the longest start of `chain`.
const longest = (moves: FieldMove[], chain: string[], key: 'from' | 'to') =>
  moves.filter(m => startsWith(chain, m[key])).sort((a, b) => b[key].length - a[key].length)[0];

// The moves of two saves, one after the other, as one: chains from before the first to
// after the second. A field moved by both goes straight to its last place, one moved
// back where it was doesn't move, and a field inside a group that moved follows it.
export function composeMoves(first: FieldMove[], then: FieldMove[]): FieldMove[] {
  // A chain between the saves, where it was before the first / where it is after the second.
  const back = (chain: string[]) => { const m = longest(first, chain, 'to'); return m ? [...m.from, ...chain.slice(m.to.length)] : chain; };
  const forward = (chain: string[]) => { const m = longest(then, chain, 'from'); return m ? [...m.to, ...chain.slice(m.from.length)] : chain; };
  const out = first.map(m => ({ from: m.from, to: forward(m.to) }));
  for (const m of then) {
    const from = back(m.from);
    if (!out.some(o => same(o.from, from))) out.push({ from, to: m.to });
  }
  return out.filter(m => !same(m.from, m.to));
}

// The field moves a content type save makes by moving uses of reusable blocks to later
// versions: every version's moves after the one used (`movesOf`, chains from the block's
// fields), one after the other, at the place of each use. `before`: the content type's
// resolved schema before the save; only fields that are there have values to move.
export function reusableBlockMoves(upgrades: ReusableBlockUpgrade[], movesOf: (uid: string, version: number) => FieldMove[], before: FieldDef[]): FieldMove[] {
  return upgrades.flatMap(u => {
    let moves: FieldMove[] = [];
    for (let v = u.from + 1; v <= u.to; v++) moves = composeMoves(moves, movesOf(u.uid, v));
    return moves
      .map(m => ({ from: [...u.chain, ...m.from], to: [...u.chain, ...m.to] }))
      .filter(m => fieldAtChain(before, m.from));
  });
}

// ── Elsewhere ────────────────────────────────────────────────────────────────

// How the builder adds a reusable block to a blocks field: named after it, with a uid
// that's free among the field's block types (`taken`).
export function reusableBlockType(def: { uid: string; title: string; description?: string }, version: number, v: ReusableBlockVersion, taken: string[] = []): BlockDef {
  let uid = def.uid;
  for (let n = 2; taken.includes(uid); n++) uid = `${def.uid.slice(0, 60)}_${n}`;
  return {
    uid, displayName: def.title, ...(def.description && { helpText: def.description }), type: 'group', fields: clone(v.fields),
    ...(v.titleField !== undefined && { titleField: v.titleField }), source: { uid: def.uid, version },
  };
}

// The schema with its reusable blocks and block groups (blockGroups.ts) as ordinary block
// types (with their fields), for a copy that goes to another project (the team library),
// where they don't exist.
export function withoutBlockSources(schema: FieldDef[]): FieldDef[] {
  const withoutGroups = (fields: FieldDef[]): FieldDef[] => fields.map(f => {
    if (f.type === 'group') return { ...f, fields: withoutGroups(f.fields) };
    if (f.type !== 'blocks' || !f.group) return f;
    const out = { ...f };
    delete out.group;
    return out;
  });
  return mapBlockTypes(withoutGroups(schema), b => {
    const out = { ...b };
    delete out.source;
    delete out.fromGroup;
    return out;
  });
}
