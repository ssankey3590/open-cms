// Immutable edits on a schema's field tree. A FieldPath is the index at each level:
// [2, 0] is the first field inside the group at top-level index 2. A modular blocks
// field's children are its block types (shaped like groups), so [3, 1, 0] is the first
// field of the second block type of the blocks field at index 3.
import { FIELD_TYPE_INFO, ID_FIELD_TYPES, toUid, type FieldDef, type FieldMove } from '@opencms/shared';
import { placeAfter } from './reorder';

export type FieldPath = number[];

function childrenOf(f: FieldDef | undefined): FieldDef[] | null {
  if (f?.type === 'group') return f.fields;
  if (f?.type === 'blocks') return f.blocks as FieldDef[];
  return null;
}

export function getField(schema: FieldDef[], path: FieldPath): FieldDef | undefined {
  let level: FieldDef[] | null = schema;
  let field: FieldDef | undefined;
  for (const i of path) {
    if (!level) return undefined;
    field = level[i];
    level = childrenOf(field);
  }
  return field;
}

// The fields at the same level as path (the parent's children).
export function siblingsAt(schema: FieldDef[], path: FieldPath): FieldDef[] {
  if (path.length <= 1) return schema;
  return childrenOf(getField(schema, path.slice(0, -1))) ?? [];
}

// Applies fn to the list of fields under parentPath ([] = top level).
function editLevel(schema: FieldDef[], parentPath: FieldPath, fn: (fields: FieldDef[]) => FieldDef[]): FieldDef[] {
  if (parentPath.length === 0) return fn(schema);
  const [head, ...rest] = parentPath as [number, ...number[]];
  return schema.map((f, i) => {
    if (i !== head) return f;
    if (f.type === 'group') return { ...f, fields: editLevel(f.fields, rest, fn) };
    if (f.type === 'blocks') return { ...f, blocks: editLevel(f.blocks as FieldDef[], rest, fn) as typeof f.blocks };
    return f;
  });
}

export function updateField(schema: FieldDef[], path: FieldPath, fn: (f: FieldDef) => FieldDef): FieldDef[] {
  const index = path[path.length - 1]!;
  return editLevel(schema, path.slice(0, -1), fields => fields.map((f, i) => (i === index ? fn(f) : f)));
}

export function removeField(schema: FieldDef[], path: FieldPath): FieldDef[] {
  const index = path[path.length - 1]!;
  return editLevel(schema, path.slice(0, -1), fields => fields.filter((_, i) => i !== index));
}

// Moves a field up (-1) or down (+1) among its siblings; returns its new path.
export function moveField(schema: FieldDef[], path: FieldPath, delta: -1 | 1): { schema: FieldDef[]; path: FieldPath } {
  const index = path[path.length - 1]!;
  const target = index + delta;
  if (target < 0 || target >= siblingsAt(schema, path).length) return { schema, path };
  const next = editLevel(schema, path.slice(0, -1), fields => {
    const copy = [...fields];
    [copy[index], copy[target]] = [copy[target]!, copy[index]!];
    return copy;
  });
  return { schema: next, path: [...path.slice(0, -1), target] };
}

// Moves a field to just after the sibling at index `after` (-1: first); returns its new path.
export function placeField(schema: FieldDef[], path: FieldPath, after: number): { schema: FieldDef[]; path: FieldPath } {
  const index = path[path.length - 1]!;
  const placed = placeAfter(siblingsAt(schema, path), index, after);
  if (placed.index === index) return { schema, path };
  return { schema: editLevel(schema, path.slice(0, -1), () => placed.list), path: [...path.slice(0, -1), placed.index] };
}

// Whether the field at `from` may go into the list under `parentPath` ([] = top level):
// not into itself or a field inside it; block types only among their blocks field's block
// types, and nothing else there; the title field (top-level index `titleIndex`) and a
// blocks field using the team's sections only at the top level; no blocks field inside a
// block type.
export function canMoveTo(schema: FieldDef[], from: FieldPath, parentPath: FieldPath, titleIndex = -1): boolean {
  const field = getField(schema, from);
  if (!field) return false;
  if (pathKey(parentPath.slice(0, from.length)) === pathKey(from)) return false;   // into itself
  const fromParent = from.length > 1 ? getField(schema, from.slice(0, -1)) : undefined;
  const target = parentPath.length ? getField(schema, parentPath) : undefined;
  if (parentPath.length && target?.type !== 'group' && target?.type !== 'blocks') return false;
  const isBlockType = fromParent?.type === 'blocks';
  // A reusable block's fields are the reusable block's (shared/reusableBlocks.ts); a block
  // group's options and their fields, the group's (shared/blockGroups.ts).
  if (inReusableBlock(schema, from) || (parentPath.length > 0 && inReusableBlock(schema, [...parentPath, 0]))) return false;
  if (inBlockGroup(schema, from) || (parentPath.length > 1 && inBlockGroup(schema, parentPath))) return false;
  if (isBlockType || target?.type === 'blocks') return isBlockType && target?.type === 'blocks' && pathKey(from.slice(0, -1)) === pathKey(parentPath);
  if (parentPath.length) {
    if (from.length === 1 && from[0] === titleIndex) return false;
    if (field.type === 'blocks' && (field.library || inBlockType(schema, parentPath))) return false;
  }
  return true;
}

// Whether the field at `path` is one of a reusable block's fields (at any depth): those
// change in the reusable block, not here. The block type itself is the content type's.
export function inReusableBlock(schema: FieldDef[], path: FieldPath): boolean {
  return path.some((_, depth) => depth > 0 && depth < path.length && isReusableBlockType(schema, path.slice(0, depth)));
}

const isReusableBlockType = (schema: FieldDef[], path: FieldPath) =>
  path.length > 1 && getField(schema, path.slice(0, -1))?.type === 'blocks' && !!(getField(schema, path) as { source?: unknown } | undefined)?.source;

// Whether the block type at `path` is one of the options of the block group its blocks
// field uses (shared/blockGroups.ts), not the field's own.
export const isGroupOption = (schema: FieldDef[], path: FieldPath) =>
  path.length > 1 && getField(schema, path.slice(0, -1))?.type === 'blocks' && !!(getField(schema, path) as { fromGroup?: boolean } | undefined)?.fromGroup;

// Whether the field at `path` is a block group's option or one of its fields (at any
// depth): those change in the block group, not here.
export function inBlockGroup(schema: FieldDef[], path: FieldPath): boolean {
  return path.some((_, depth) => depth > 0 && isGroupOption(schema, path.slice(0, depth + 1)));
}

// Whether the list under parentPath is inside a block type.
function inBlockType(schema: FieldDef[], parentPath: FieldPath): boolean {
  return parentPath.some((_, depth) => depth > 0 && getField(schema, parentPath.slice(0, depth))?.type === 'blocks');
}

// Moves the field at `from` into the list under `parentPath`, just after the item at
// index `after` there (-1: first), and returns its new path; within its own list it's
// placeField. Moving into another list gives it a uid of its own there if it's taken.
// No change for a move canMoveTo refuses.
export function moveFieldTo(schema: FieldDef[], from: FieldPath, parentPath: FieldPath, after: number, titleIndex = -1): { schema: FieldDef[]; path: FieldPath } {
  const fromParent = from.slice(0, -1);
  if (pathKey(fromParent) === pathKey(parentPath)) return placeField(schema, from, after);
  if (!canMoveTo(schema, from, parentPath, titleIndex)) return { schema, path: from };
  const field = getField(schema, from)!;
  const taken = (parentPath.length ? childrenOf(getField(schema, parentPath)) ?? [] : schema).map(f => f.uid);
  const moved = taken.includes(field.uid) ? { ...field, uid: uniqueUid(field.uid, taken) } : field;

  // Taking it out shifts its later siblings up: so does the target, if it's one of them or inside one.
  const target = [...parentPath];
  const depth = fromParent.length;
  if (target.length > depth && pathKey(target.slice(0, depth)) === pathKey(fromParent) && target[depth]! > from[depth]!) target[depth]!--;
  const without = removeField(schema, from);
  const at = after + 1;
  return { schema: editLevel(without, target, fields => [...fields.slice(0, at), moved, ...fields.slice(at)]), path: [...target, at] };
}

// Whether the list under parentPath sits inside another list (a group with multiple
// items) or a blocks field, at any depth above it: an Auto ID field only goes in a list
// that is itself at the top of a content type (validateSchema's `where.outer`).
export function inOuterList(schema: FieldDef[], parentPath: FieldPath): boolean {
  return parentPath.slice(0, -1).some((_, depth) => {
    const f = getField(schema, parentPath.slice(0, depth + 1));
    return !!f && (f.type === 'blocks' || (f.type === 'group' && !!f.multiple));
  });
}

// Where "Place after" can put the field at `path`: after one of its siblings (or first),
// and into a group among them, first or after one of its fields (`inside`). value: one
// key per choice; current: the key of where it is now.
export interface PlaceChoice { value: string; label: string; parentPath: FieldPath; after: number; inside: boolean }

export function placeChoices(schema: FieldDef[], path: FieldPath, titleIndex = -1): { choices: PlaceChoice[]; current: string } {
  const parent = path.slice(0, -1);
  const index = path[path.length - 1]!;
  const name = (f: FieldDef) => f.displayName || f.uid || 'Unnamed';
  const choice = (parentPath: FieldPath, after: number, label: string, inside = false): PlaceChoice =>
    ({ value: `${pathKey(parentPath)}|${after}`, label, parentPath, after, inside });
  const choices = [choice(parent, -1, '(At the start)')];
  siblingsAt(schema, path).forEach((f, i) => {
    if (i === index) return;
    choices.push(choice(parent, i, `${i + 1}. ${name(f)}`));
    const group = [...parent, i];
    if (f.type !== 'group' || !canMoveTo(schema, path, group, titleIndex)) return;
    choices.push(choice(group, -1, `${name(f)}: at the start`, true));
    f.fields.forEach((sub, j) => choices.push(choice(group, j, `${name(f)} › ${name(sub)}`, true)));
  });
  return { choices, current: `${pathKey(parent)}|${index - 1}` };
}

// Appends a field under parentPath ([] = top level); returns its path.
export function appendField(schema: FieldDef[], parentPath: FieldPath, field: FieldDef): { schema: FieldDef[]; path: FieldPath } {
  const count = parentPath.length ? childrenOf(getField(schema, parentPath))?.length ?? 0 : schema.length;
  return { schema: editLevel(schema, parentPath, fields => [...fields, field]), path: [...parentPath, count] };
}

// ── Copy and paste ───────────────────────────────────────────────────────────
// A copied field takes everything in it along (a group's fields, a blocks field's block
// types). It can go into any list where it would be valid: into a modular blocks field
// as a block type (a group or another block type), elsewhere as a field (a block type
// then becomes a group).

export type SchemaKind = 'content-type' | 'global-field' | 'section' | 'reusable-block' | 'block-group';

// Whether f or any field inside it passes the test.
function contains(f: FieldDef, test: (f: FieldDef) => boolean): boolean {
  return test(f) || (childrenOf(f) ?? []).some(c => contains(c, test));
}

// Why `field` can't be pasted into the list under parentPath ([] = top level) of a
// schema of that kind, or null if it can. The same rules as validateSchema's, so a
// paste never makes the schema invalid for where it went. opencms.py's paste_problem and
// pasted_field (skills/opencms/scripts) do the same for Claude: keep them alike.
export function pasteProblem(schema: FieldDef[], field: FieldDef, parentPath: FieldPath, kind: SchemaKind): string | null {
  const target = parentPath.length ? getField(schema, parentPath) : undefined;
  if (parentPath.length && target?.type !== 'group' && target?.type !== 'blocks') return 'Fields can only be pasted into a group or modular blocks';
  if (parentPath.length && inReusableBlock(schema, [...parentPath, 0])) return 'The fields of a reusable block are changed in the reusable block';
  if (parentPath.length > 1 && inBlockGroup(schema, parentPath)) return 'The options of a block group are changed in the block group';
  if (target?.type === 'blocks') {
    if (target.library) return 'The block types of this field are the team’s sections';
    if (field.type !== 'group') return 'Only a group or a block type can be pasted as a block type';
  }
  const has = (type: FieldDef['type']) => contains(field, f => f.type === type);
  const what = kind === 'section' ? 'A section' : kind === 'reusable-block' ? 'A reusable block' : kind === 'block-group' ? 'A block group’s option' : 'A global field';
  if (kind !== 'content-type' && has('blocks')) return `${what} can’t contain a modular blocks field`;
  // A block group's options sit in content types, which may hold global fields.
  if (kind !== 'content-type' && kind !== 'block-group' && has('global_field')) return `${what} can’t contain a global field`;
  if (kind === 'section' && has('reference')) return 'A section is shared by the team’s projects, so it can’t link to one project’s entries';
  if (kind === 'section' && has('taxonomy')) return 'A section is shared by the team’s projects, so it can’t use one project’s taxonomies';
  if (has('blocks') && (target?.type === 'blocks' || inBlockType(schema, parentPath))) return 'A block can’t contain another modular blocks field';
  if (field.type === 'blocks' && field.library) {
    if (parentPath.length) return 'Only a top-level field can use the team’s sections';
    if (schema.some(f => f.type === 'blocks' && f.library)) return 'Only one field can use the team’s sections';
  }
  // The ID fields paste where they could be added: only directly into a list of groups of
  // a content type, an Auto ID once per list, Parent ID and Child IDs only with one there.
  if (ID_FIELD_TYPES.includes(field.type)) {
    if (kind !== 'content-type') return 'Auto ID fields belong to a content type';
    if (!target || target.type !== 'group' || !target.multiple || inBlockType(schema, parentPath) || inOuterList(schema, parentPath))
      return 'Auto ID fields go directly in a list of groups';
    if (field.type === 'auto_id') {
      if (target.fields.some(f => f.type === 'auto_id')) return 'A list can have one Auto ID';
    } else {
      if (!target.fields.some(f => f.type === 'auto_id')) return 'Add an Auto ID to this list first';
      if (target.fields.some(f => f.type === field.type)) return field.type === 'parent_id' ? 'A list can have one Parent ID' : 'A list can have one Child IDs field';
    }
  } else if (contains(field, f => ID_FIELD_TYPES.includes(f.type))) {
    // A field holding a list with ID fields: that list must still sit at the top level or in
    // single groups (a group pasted into modular blocks becomes a block type), never translatable.
    if (kind !== 'content-type') return 'Auto ID fields belong to a content type';
    if (target?.type === 'blocks' || (target?.type === 'group' && target.multiple) || inOuterList(schema, parentPath))
      return 'A list with Auto IDs can’t go inside another list or modular blocks';
    if (parentPath.length && getField(schema, parentPath.slice(0, 1))?.localized) return 'A list with Auto IDs can’t be translatable';
  }
  return null;
}

// Pastes a copy of `field` into the list under parentPath, just after the item at index
// `after` there (-1: first; default: last), and returns its path. pasteProblem must
// allow it. Fitted to where it goes: a block type there, a group elsewhere, translatable
// only at the top level of a content type or global field; a uid that's taken there
// gets a new one, and a name that's taken there gets " (copy)".
export function pasteField(schema: FieldDef[], field: FieldDef, parentPath: FieldPath, kind: SchemaKind, after?: number): { schema: FieldDef[]; path: FieldPath } {
  const intoBlocks = parentPath.length > 0 && getField(schema, parentPath)?.type === 'blocks';
  const siblings = (parentPath.length ? childrenOf(getField(schema, parentPath)) : schema) ?? [];
  // A block type has a titleField and nothing of required, multiple, printAs or localized;
  // only a content type's top-level fields can be unique. A reusable block pasted is a
  // block type (or group) of its own: it no longer follows the reusable block, nor a block
  // group's option its group; a blocks field keeps its options as its own, without the group.
  const { titleField, startsSection, required, multiple, printAs, localized, unique, ...rest } = structuredClone(field) as FieldDef & { titleField?: string; startsSection?: boolean; printAs?: string; unique?: boolean; source?: unknown; fromGroup?: boolean };
  delete rest.source;
  delete rest.fromGroup;
  if (rest.type === 'blocks' && rest.group) {
    delete rest.group;
    rest.blocks = rest.blocks.map(b => {
      const own = { ...b };
      delete own.fromGroup;
      return own;
    });
  }
  const copy = {
    ...rest,
    ...(intoBlocks
      ? { ...(titleField !== undefined && { titleField }), ...(startsSection !== undefined && { startsSection }) }
      : { ...(required !== undefined && { required }), ...(multiple !== undefined && { multiple }), ...(printAs !== undefined && { printAs }) }),
    ...(localized !== undefined && !intoBlocks && !parentPath.length && kind !== 'section' && kind !== 'reusable-block' && { localized }),
    ...(unique !== undefined && !parentPath.length && kind === 'content-type' && { unique }),
  } as FieldDef;
  if (copy.type === 'text' && copy.options?.slugSource && !siblings.some(s => s.uid === copy.options!.slugSource && s.type === 'text' && !s.multiple)) {
    const opts = { ...copy.options };
    delete opts.slugSource;
    copy.options = Object.keys(opts).length ? opts : undefined;
  }

  const taken = siblings.map(f => f.uid);
  if (taken.includes(copy.uid) || siblings.some(f => f.displayName === copy.displayName)) {
    // A uid that follows its name ("title", "title_2") follows the new name.
    const base = toUid(copy.displayName || FIELD_TYPE_INFO[copy.type].label);
    const followed = copy.uid === base || new RegExp(`^${base}_\\d+$`).test(copy.uid);
    if (siblings.some(f => f.displayName === copy.displayName)) copy.displayName = `${copy.displayName} (copy)`;
    copy.uid = uniqueUid(followed ? toUid(copy.displayName) : copy.uid, taken);
  }

  const at = after === undefined ? siblings.length : after + 1;
  return { schema: editLevel(schema, parentPath, fields => [...fields.slice(0, at), copy, ...fields.slice(at)]), path: [...parentPath, at] };
}

export function uniqueUid(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base.slice(0, 60)}_${n}`;
    if (!taken.includes(candidate)) return candidate;
  }
}

// The uid a field gets from its display name (or its type's label while the name is empty).
export function uidFromName(f: FieldDef, siblings: FieldDef[]): string {
  const others = siblings.filter(s => s !== f).map(s => s.uid);
  return uniqueUid(toUid(f.displayName || FIELD_TYPE_INFO[f.type].label), others);
}

// A field's uid follows its display name until someone types a uid of their own
// (detected as: the uid no longer matches what the current name produces).
export function followsDisplayName(f: FieldDef, siblings: FieldDef[]): boolean {
  return f.uid === uidFromName(f, siblings);
}

// 'contacts/email' style chains for every field, used to tell saved fields (whose
// uid is locked) from new ones.
export function uidChain(schema: FieldDef[], path: FieldPath): string {
  return path.map((_, depth) => getField(schema, path.slice(0, depth + 1))?.uid).join('/');
}

export function allUidChains(schema: FieldDef[], prefix = ''): Set<string> {
  const out = new Set<string>();
  for (const f of schema) {
    const chain = prefix ? `${prefix}/${f.uid}` : f.uid;
    out.add(chain);
    const children = childrenOf(f);
    if (children) allUidChains(children, chain).forEach(c => out.add(c));
  }
  return out;
}

// Splits a validation issue path ([2, 'fields', 0, 'uid'], or [3, 'blocks', 1, 'fields',
// 0, 'uid'] inside blocks) into the field it is about ([2, 0]) and the property within
// that field (['uid']).
export function issueTarget(path: (string | number)[]): { fieldPath: FieldPath; rest: (string | number)[] } {
  const fieldPath: FieldPath = [];
  let i = 0;
  while (typeof path[i] === 'number') {
    fieldPath.push(path[i] as number);
    i++;
    if ((path[i] === 'fields' || path[i] === 'blocks') && typeof path[i + 1] === 'number') i++;
    else break;
  }
  return { fieldPath, rest: path.slice(i) };
}

export const pathKey = (path: FieldPath) => path.join('.');

// ── Moves to save (their values move with them, shared/fieldMoves.ts) ────────
// Chains are uids from the top (uidChain split on '/'). Each move goes from where the
// field is in the saved schema to where it is in the draft.

const startsWith = (chain: string[], prefix: string[]) => prefix.length <= chain.length && prefix.every((u, i) => chain[i] === u);
const same = (a: string[], b: string[]) => a.length === b.length && startsWith(a, b);
const withPrefix = (chain: string[], from: string[], to: string[]) => (startsWith(chain, from) ? [...to, ...chain.slice(from.length)] : chain);

// Where the field now at `chain` was in the saved schema.
export function originOf(moves: FieldMove[], chain: string[]): string[] {
  const m = [...moves].sort((a, b) => b.to.length - a.to.length).find(x => startsWith(chain, x.to));
  return m ? withPrefix(chain, m.to, m.from) : chain;
}

// The moves after the field at `from` moved to `to`. A field that's in the saved schema
// (`saved`: its uid chains, joined with '/') gets a move from where it was saved; one
// moved back there needs none; fields moved into it earlier go along with it.
export function recordMove(moves: FieldMove[], saved: Set<string>, from: string[], to: string[]): FieldMove[] {
  const origin = originOf(moves, from);
  const next = moves.filter(m => !same(m.to, from)).map(m => ({ ...m, to: withPrefix(m.to, from, to) }));
  if (!saved.has(origin.join('/')) || same(origin, to)) return next;
  return [...next, { from: origin, to }];
}

// The moves after the field at `from` was renamed (its chain is `to` now).
export const renameInMoves = (moves: FieldMove[], from: string[], to: string[]): FieldMove[] =>
  moves.map(m => ({ ...m, to: withPrefix(m.to, from, to) }));

// The moves after the field at `chain` was removed: its values (and those of fields in it) stay where they were, hidden.
export const dropMovesUnder = (moves: FieldMove[], chain: string[]): FieldMove[] => moves.filter(m => !startsWith(m.to, chain));
