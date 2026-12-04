// Moving fields within a content type's schema, with their values (docs/design.md §4:
// schema changes over time). The builder records each move it makes, from where the field
// was saved to where it is now, and the save sends them; the server checks them
// (checkMoves), compares the schemas as if the moves had been made in the old one (so a
// moved field isn't "removed"), and moves the values of every entry (moveValues).
//
// A move's ends are uid chains: ['contacts', 'email'] is the email field of the contacts
// group; through a modular blocks field the block type is a step of its own:
// ['sections', 'hero', 'heading'].
import type { EntryValues } from './entries';
import { BLOCK_KEY, type FieldDef } from './fields';
import type { SchemaChange } from './schemaDiff';

export interface FieldMove { from: string[]; to: string[] }

export const MAX_FIELD_MOVES = 250;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
// Values and schemas are plain JSON.
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

// The kind of value each step of a chain sits in: an object (the top level, a group), an
// item of a list (a multiple group), or an item of one block type of a blocks field (the
// step after the blocks field names the block type). Null when the chain isn't a field.
interface Step { field: FieldDef; uid: string; blockType?: string }

function walk(schema: FieldDef[], chain: string[]): Step[] | null {
  const steps: Step[] = [];
  let level: FieldDef[] = schema;
  for (let i = 0; i < chain.length; i++) {
    const field = level.find(f => f.uid === chain[i]);
    if (!field) return null;
    if (field.type === 'blocks' && i < chain.length - 1) {
      const bt = field.blocks.find(b => b.uid === chain[i + 1]);
      if (!bt) return null;
      steps.push({ field, uid: field.uid, blockType: bt.uid });
      level = bt.fields;
      i++;
      continue;
    }
    steps.push({ field, uid: field.uid });
    if (i < chain.length - 1) {
      if (field.type !== 'group') return null;
      level = field.fields;
    }
  }
  return steps;
}

// The field a chain names, or undefined.
export function fieldAtChain(schema: FieldDef[], chain: string[]): FieldDef | undefined {
  return walk(schema, chain)?.at(-1)?.field;
}

const isList = (s: Step) => s.blockType !== undefined || (s.field.type === 'group' && !!s.field.multiple);
// Steps a value goes through: the same in both schemas (same uid, list-ness and block type).
const sameStep = (a: Step, b: Step) => a.uid === b.uid && a.blockType === b.blockType && isList(a) === isList(b) && a.field.type === b.field.type;

// Problems with the moves of a save (none: they can be made), as messages. `before` and
// `after` are the resolved schemas (global fields as groups) of the content type before
// and after the save; `stored`, the schemas as saved, where a move can't reach into a
// global field's own fields (they belong to the global field).
export function checkMoves(moves: FieldMove[], before: FieldDef[], after: FieldDef[], stored?: { before: FieldDef[]; after: FieldDef[] }): string[] {
  const problems: string[] = [];
  const seen = { from: new Set<string>(), to: new Set<string>() };
  const leaving = new Set(moves.map(m => m.from.join('.')));
  if (moves.length > MAX_FIELD_MOVES) return [`At most ${MAX_FIELD_MOVES} fields can move in one save`];
  for (const m of moves) {
    const name = `${m.from.join('.')} → ${m.to.join('.')}`;
    const from = walk(before, m.from);
    const to = walk(after, m.to);
    if (!from) { problems.push(`${name}: there's no field ${m.from.join('.')} to move`); continue; }
    if (!to) { problems.push(`${name}: there's no field ${m.to.join('.')} to move it to`); continue; }
    if (stored && (!walk(stored.before, m.from) || !walk(stored.after, m.to))) { problems.push(`${name}: fields of a global field move with it, not on their own`); continue; }
    const [a, b] = [from.at(-1)!.field, to.at(-1)!.field];
    if (a.type !== b.type || !!a.multiple !== !!b.multiple) problems.push(`${name}: it would change type on the way`);
    // Onto a field that stays: its values would be lost.
    if (walk(before, m.to) && !leaving.has(m.to.join('.')) && m.to.join('.') !== m.from.join('.')) problems.push(`${name}: ${m.to.join('.')} is already a field`);
    if (seen.from.has(m.from.join('.'))) problems.push(`${name}: ${m.from.join('.')} moves twice`);
    if (seen.to.has(m.to.join('.'))) problems.push(`${name}: two fields would move to ${m.to.join('.')}`);
    seen.from.add(m.from.join('.'));
    seen.to.add(m.to.join('.'));
  }
  return problems;
}

// ── Values ───────────────────────────────────────────────────────────────────

// The empty values, which don't make a list item of their own when moved into a list.
const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0) || (isObj(v) && Object.keys(v).length === 0);

// Takes the value at `steps` out of `node`: through a list, out of its first item (the
// other items keep theirs, hidden).
function take(node: Obj, steps: Step[]): unknown {
  const [s, ...rest] = steps;
  if (!s) return undefined;
  if (rest.length === 0) {
    const v = node[s.uid];
    delete node[s.uid];
    return v;
  }
  const inner = node[s.uid];
  if (s.blockType !== undefined) {
    const item = Array.isArray(inner) ? inner.find(x => isObj(x) && x[BLOCK_KEY] === s.blockType) : undefined;
    return isObj(item) ? take(item, rest) : undefined;
  }
  if (isList(s)) return Array.isArray(inner) && isObj(inner[0]) ? take(inner[0], rest) : undefined;
  return isObj(inner) ? take(inner, rest) : undefined;
}

// Puts `value` at `steps` in `node`: into a list's first item (made if there's none), an
// object merged into one that's there (its own keys win).
function put(node: Obj, steps: Step[], value: unknown) {
  const [s, ...rest] = steps;
  if (!s) return;
  if (rest.length === 0) {
    node[s.uid] = isObj(value) && isObj(node[s.uid]) ? { ...(node[s.uid] as Obj), ...value } : value;
    return;
  }
  if (isList(s)) {
    const list = Array.isArray(node[s.uid]) ? (node[s.uid] as unknown[]) : [];
    let item = s.blockType !== undefined ? list.find(x => isObj(x) && x[BLOCK_KEY] === s.blockType) : list[0];
    if (!isObj(item)) {
      if (isEmpty(value)) return;
      item = s.blockType !== undefined ? { [BLOCK_KEY]: s.blockType } : {};
      list.push(item);
    }
    node[s.uid] = list;
    put(item as Obj, rest, value);
    return;
  }
  if (!isObj(node[s.uid])) node[s.uid] = {};
  put(node[s.uid] as Obj, rest, value);
}

// Moves within `node` (values at one level). A move whose ends start with the same
// container (a group, a list, a block type) goes into it, item by item for a list; the
// others are made here: every value taken out (deepest first, so a field leaving a group
// that moves too leaves first), then put in (shallowest first, so a field moving into a
// group that moves too goes in after it).
function moveIn(node: Obj, moves: { from: Step[]; to: Step[] }[]) {
  const inner = new Map<string, { from: Step[]; to: Step[] }[]>();
  const here: typeof moves = [];
  for (const m of moves) {
    const [a, b] = [m.from[0]!, m.to[0]!];
    if (m.from.length > 1 && m.to.length > 1 && sameStep(a, b)) {
      const key = `${a.uid}/${a.blockType ?? ''}`;
      inner.set(key, [...(inner.get(key) ?? []), { from: m.from.slice(1), to: m.to.slice(1) }]);
    } else here.push(m);
  }
  for (const [key, ms] of inner) {
    const [uid, blockType] = key.split('/') as [string, string];
    const v = node[uid];
    const items = Array.isArray(v) ? v : [v];
    for (const item of items) {
      if (!isObj(item) || (blockType && item[BLOCK_KEY] !== blockType)) continue;
      moveIn(item, ms);
    }
  }
  const taken = [...here]
    .map((m, i) => ({ m, i }))
    .sort((x, y) => y.m.from.length - x.m.from.length || x.i - y.i)
    .map(({ m }) => ({ m, value: take(node, m.from) }));
  taken
    .sort((x, y) => x.m.to.length - y.m.to.length)
    .forEach(({ m, value }) => { if (value !== undefined) put(node, m.to, value); });
}

// An entry's values (or a translation's, a snapshot's, a published copy's) with the moves
// made. `before` / `after`: the resolved schemas before and after the save. Values the
// moves don't touch are as they were; the input isn't changed.
export function moveValues(values: EntryValues, moves: FieldMove[], before: FieldDef[], after: FieldDef[]): EntryValues {
  const steps = moves.map(m => ({ from: walk(before, m.from), to: walk(after, m.to) }))
    .filter((m): m is { from: Step[]; to: Step[] } => !!m.from && !!m.to);
  if (steps.length === 0) return values;
  const copy = clone(values);
  moveIn(copy, steps);
  return copy;
}

// ── Moves inside a global field ──────────────────────────────────────────────

// Where a content type's (stored) schema uses the global field `uid`: the chain of each
// global_field reference to it, at the top, in groups and in block types.
export function globalFieldUses(schema: FieldDef[], uid: string, prefix: string[] = []): string[][] {
  return schema.flatMap((f): string[][] => {
    const chain = [...prefix, f.uid];
    if (f.type === 'global_field') return f.globalFieldUid === uid ? [chain] : [];
    if (f.type === 'group') return globalFieldUses(f.fields, uid, chain);
    if (f.type === 'blocks') return f.blocks.flatMap(b => globalFieldUses(b.fields, uid, [...chain, b.uid]));
    return [];
  });
}

// A global field's moves as moves of a content type that uses it, at each place it does.
export function movesAt(uses: string[][], moves: FieldMove[]): FieldMove[] {
  return uses.flatMap(at => moves.map(m => ({ from: [...at, ...m.from], to: [...at, ...m.to] })));
}

// ── The schema ───────────────────────────────────────────────────────────────

// The old schema as if the moves had been made in it, to compare with the new one: a
// moved field is then where it is now (with its old settings), so the comparison shows
// what else changed. `schema` is the stored (unresolved) one; moves through a global
// field's own fields can't be made in the builder, and are left out.
export function withMovesMade(schema: FieldDef[], moves: FieldMove[]): FieldDef[] {
  let out = clone(schema);
  // Deepest first: a field leaving a group that moves too is taken out of it before it goes.
  const taken = [...moves].sort((a, b) => b.from.length - a.from.length)
    .map(m => ({ m, field: removeAt(out, m.from) })).filter(x => x.field);
  for (const { m, field } of taken.sort((x, y) => x.m.to.length - y.m.to.length)) out = insertAt(out, m.to, field!);
  return out;
}

function childList(f: FieldDef | undefined, next?: string): FieldDef[] | null {
  if (f?.type === 'group') return f.fields;
  if (f?.type === 'blocks') return f.blocks.find(b => b.uid === next)?.fields ?? null;
  return null;
}

function listAt(schema: FieldDef[], chain: string[]): FieldDef[] | null {
  let level: FieldDef[] | null = schema;
  for (let i = 0; i < chain.length && level; i++) {
    const f: FieldDef | undefined = level.find(x => x.uid === chain[i]);
    if (f?.type === 'blocks') { level = childList(f, chain[i + 1]); i++; } else level = childList(f);
  }
  return level;
}

function removeAt(schema: FieldDef[], chain: string[]): FieldDef | null {
  const level = listAt(schema, chain.slice(0, -1));
  const i = level?.findIndex(f => f.uid === chain.at(-1)) ?? -1;
  return i === -1 ? null : level!.splice(i, 1)[0]!;
}

function insertAt(schema: FieldDef[], chain: string[], field: FieldDef): FieldDef[] {
  const level = listAt(schema, chain.slice(0, -1));
  level?.push({ ...field, uid: chain.at(-1)! });
  return schema;
}

// What the confirmation lists for the moves, besides the other changes: a move out of a
// list is breaking (only its first item's value moves).
export function moveChanges(moves: FieldMove[], before: FieldDef[], after: FieldDef[]): SchemaChange[] {
  return moves.flatMap((m): SchemaChange[] => {
    const from = walk(before, m.from);
    const to = walk(after, m.to);
    if (!from || !to) return [];
    const name = (steps: Step[]) => steps.map(s => s.field.displayName).join(' › ');
    const path = name(to);
    const shared = (() => { let k = 0; while (k < from.length - 1 && k < to.length - 1 && sameStep(from[k]!, to[k]!)) k++; return k; })();
    const leftList = from.slice(shared, -1).find(isList);
    const enteredList = to.slice(shared, -1).find(isList);
    if (leftList) {
      return [{ path, message: `Moved from ${name(from)}, out of the list ${leftList.field.displayName}: the first item's value moves with it; the other items' values are hidden.`, breaking: true }];
    }
    const into = enteredList ? ` Existing values go into the first item of ${enteredList.field.displayName}.` : '';
    return [{ path, message: `Moved from ${name(from)}. Existing values move with it.${into}`, breaking: false }];
  });
}