// Auto IDs (docs/design.md §4 "Auto IDs"): a list of groups (a group with multiple items)
// can number its items with an Auto ID field, "CAD-7": the Prefix set in the content model,
// then the number, padded with zeros to Digits. A Parent ID field holds the ID of another
// item of the same list, and a Child IDs field lists the items whose parent an item is.
// Numbering is per entry and per list; the entry keeps the highest number each list has
// given out (`idCounters`), so Keep IDs (recount 'manual') never gives a number out twice,
// and Recount automatically ('on_remove') closes the gaps on every save.
//
// The server numbers items on every save and the form as soon as an item is added, both
// with this code. IDs are read with plain string checks: a prefix never becomes a RegExp.
import type { FieldDef, GroupField } from './fields';

export const AUTO_ID_LIMITS = { maxPrefixLength: 30, maxDigits: 10, maxIdLength: 64 } as const;

export const RECOUNT_MODES = ['manual', 'on_remove'] as const;
export type RecountMode = (typeof RECOUNT_MODES)[number];
export const RECOUNT_LABELS: Record<RecountMode, string> = { manual: 'Keep IDs', on_remove: 'Recount automatically' };

// How a recount on request numbers the items: closing the gaps (keeping the IDs' order) or
// by their place in the list.
export const RECOUNT_ORDERS = ['gaps', 'order'] as const;
export type RecountOrder = (typeof RECOUNT_ORDERS)[number];

export interface AutoIdOptions { prefix?: string; digits?: number; start?: number; recount?: RecountMode }

export interface IdFormat { prefix: string; digits: number }

// A list with an Auto ID: the uids of its Auto ID, Parent ID and Child IDs fields, and the settings.
export interface IdList extends IdFormat {
  field: string;
  parent: string | null;
  children: string | null;
  start: number;
  recount: RecountMode;
}

// The highest number each list of an entry has given out, by the list's path ("tasks").
export type IdCounters = Record<string, number>;

type Item = Record<string, unknown>;

const PREFIX_CHARACTERS = /^[\p{L}\p{N} _./:-]*$/u;
const DIGITS = /^\d+$/;

export function prefixProblem(prefix: string): string | null {
  if (prefix.length > AUTO_ID_LIMITS.maxPrefixLength) return `At most ${AUTO_ID_LIMITS.maxPrefixLength} characters`;
  if (!PREFIX_CHARACTERS.test(prefix)) return 'Use only letters, digits, spaces and - _ . / :';
  return null;
}

export function digitsProblem(digits: number): string | null {
  return Number.isInteger(digits) && digits >= 1 && digits <= AUTO_ID_LIMITS.maxDigits ? null : `Enter a whole number from 1 to ${AUTO_ID_LIMITS.maxDigits}`;
}

export function formatId(format: IdFormat, n: number): string {
  return format.prefix + String(n).padStart(format.digits, '0');
}

// The number in `id`, or null unless it's the prefix and a number written exactly as formatId writes it.
export function idNumber(format: IdFormat, id: unknown): number | null {
  if (typeof id !== 'string' || !id.startsWith(format.prefix)) return null;
  const rest = id.slice(format.prefix.length);
  if (!DIGITS.test(rest) || rest.length > 15) return null;
  const n = Number(rest);
  return formatId(format, n) === id ? n : null;
}

// The list a group with multiple items makes, when it has an Auto ID; null otherwise.
export function idListOf(f: FieldDef): IdList | null {
  if (f.type !== 'group' || !f.multiple) return null;
  const auto = f.fields.find(c => c.type === 'auto_id');
  if (!auto || auto.type !== 'auto_id') return null;
  const o = auto.options ?? {};
  return {
    field: auto.uid,
    parent: f.fields.find(c => c.type === 'parent_id')?.uid ?? null,
    children: f.fields.find(c => c.type === 'child_ids')?.uid ?? null,
    prefix: o.prefix ?? '',
    digits: o.digits ?? 1,
    start: o.start ?? 1,
    recount: o.recount ?? 'manual',
  };
}

// Every list with an Auto ID in a resolved schema: at the top level or in single groups
// (validateSchema keeps them out of other lists and blocks). `key` is its dotted path.
export function idListsOf(schema: FieldDef[], path: string[] = []): { key: string; path: string[]; field: GroupField; list: IdList }[] {
  return schema.flatMap(f => {
    if (f.type !== 'group') return [];
    const at = [...path, f.uid];
    const list = idListOf(f);
    if (list) return [{ key: at.join('.'), path: at, field: f, list }];
    return f.multiple ? [] : idListsOf(f.fields, at);
  });
}

const isObject = (v: unknown): v is Item => typeof v === 'object' && v !== null && !Array.isArray(v);
const isEmpty = (v: unknown) => v === undefined || v === null || v === '';
const copy = (items: unknown[]): unknown[] => items.map(item => (isObject(item) ? { ...item } : item));

// Each item's Child IDs: the IDs of the items whose parent it is, in list order (replacing
// whatever was there). Items without an ID have none.
export function withChildIds<T>(list: IdList, items: T[]): T[] {
  if (!list.children) return items;
  return items.map(item => {
    if (!isObject(item)) return item;
    const id = item[list.field];
    const children = isEmpty(id) ? [] : items.flatMap(other =>
      isObject(other) && other !== item && list.parent && other[list.parent] === id && !isEmpty(other[list.field]) ? [other[list.field] as string] : []);
    return { ...item, [list.children!]: children };
  });
}

// No parent is null; Child IDs are worked out again.
function finish(list: IdList, items: unknown[]): unknown[] {
  const tidy = list.parent
    ? items.map(item => (isObject(item) ? { ...item, [list.parent!]: isEmpty(item[list.parent!]) ? null : item[list.parent!] } : item))
    : items;
  return withChildIds(list, tidy);
}

// Gives the items new IDs (`numbers`: item index → number) and points Parent IDs at them.
function renumber(list: IdList, items: unknown[], numbers: Map<number, number>): unknown[] {
  const renamed = new Map<string, string>();
  numbers.forEach((n, i) => {
    const old = (items[i] as Item)[list.field];
    if (typeof old === 'string' && old !== '' && !renamed.has(old)) renamed.set(old, formatId(list, n));
  });
  return items.map((item, i) => {
    if (!isObject(item)) return item;
    const out: Item = { ...item };
    const n = numbers.get(i);
    if (n !== undefined) out[list.field] = formatId(list, n);
    const parent = list.parent ? item[list.parent] : undefined;
    if (list.parent && typeof parent === 'string' && renamed.has(parent)) out[list.parent] = renamed.get(parent);
    return out;
  });
}

// Clears the Parent IDs that point at a removed item: one of the list's IDs given out
// before (up to `counter`) that no item holds now. Recount automatically may give that
// number to another item. Higher IDs are for items numbered in this same save.
function withoutRemovedParents(list: IdList, items: unknown[], counter?: number): unknown[] {
  if (!list.parent || counter === undefined) return items;
  const held = new Set(items.map(item => (isObject(item) ? item[list.field] : undefined)));
  return items.map(item => {
    if (!isObject(item)) return item;
    const parent = item[list.parent!];
    const n = idNumber(list, parent);
    return n !== null && n <= counter && !held.has(parent) ? { ...item, [list.parent!]: null } : item;
  });
}

// Closes the gaps between the items' numbers (the same number gets the same new one, so a
// clash is still reported), keeping their order, from the start number.
function closeGaps(list: IdList, items: unknown[], only: (i: number) => boolean): { numbers: Map<number, number>; last: number } {
  const found = items.map((item, i) => (only(i) && isObject(item) ? idNumber(list, item[list.field]) : null));
  const distinct = [...new Set(found.filter((n): n is number => n !== null))].sort((a, b) => a - b);
  const next = new Map(distinct.map((n, k) => [n, list.start + k]));
  const numbers = new Map<number, number>();
  found.forEach((n, i) => { if (n !== null) numbers.set(i, next.get(n)!); });
  return { numbers, last: list.start + distinct.length - 1 };
}

// Numbers the items that have no ID yet, in list order, after the highest number the list
// has given out (`counter`) or holds. Keep IDs leaves the IDs items have; Recount
// automatically closes the gaps first. IDs that aren't the list's are left as they are
// (idProblems reports them). Returns new items (the ones given aren't changed).
export function assignIds<T>(list: IdList, items: T[], counter?: number): { items: T[]; counter: number } {
  let out = copy(items);
  let base: number;
  if (list.recount === 'on_remove') {
    out = withoutRemovedParents(list, out, counter);
    const { numbers, last } = closeGaps(list, out, () => true);
    out = renumber(list, out, numbers);
    base = last;
  } else {
    const highest = out.reduce<number>((max, item) => Math.max(max, isObject(item) ? idNumber(list, item[list.field]) ?? -Infinity : -Infinity), -Infinity);
    base = Math.max(counter ?? -Infinity, list.start - 1, highest);
  }
  out = out.map(item => (isObject(item) && isEmpty(item[list.field]) ? { ...item, [list.field]: formatId(list, ++base) } : item));
  return { items: finish(list, out) as T[], counter: base };
}

// Numbers every item again: closing the gaps between their numbers (items without one
// come after) or by their place in the list. The counter starts over.
export function recountIds<T>(list: IdList, items: T[], mode: RecountOrder): { items: T[]; counter: number } {
  let numbers: Map<number, number>;
  if (mode === 'order') {
    numbers = new Map(items.map((_, i) => [i, list.start + i]));
  } else {
    const gaps = closeGaps(list, items, () => true);
    numbers = gaps.numbers;
    let next = gaps.last;
    items.forEach((_, i) => { if (!numbers.has(i)) numbers.set(i, ++next); });
  }
  const numbered = new Map([...numbers].filter(([i]) => isObject(items[i])));
  return { items: finish(list, renumber(list, items, numbered)) as T[], counter: list.start + items.length - 1 };
}

// The items' IDs written with another list's settings (its prefix and digits); with another
// start number, numbered again from it, keeping their order.
export function rewriteIds(from: IdList, to: IdList, items: unknown[], counter?: number): { items: unknown[]; counter: number | undefined } {
  const numbers = new Map<number, number>();
  items.forEach((item, i) => {
    const n = isObject(item) ? idNumber(from, item[from.field]) : null;
    if (n !== null) numbers.set(i, n);
  });
  // Read with the old settings, written with the new: same field, new prefix and digits.
  const moved = items.map(item => (isObject(item) && from.field !== to.field && from.field in item ? { ...item, [to.field]: item[from.field] } : item));
  const out = renumber(to, moved, numbers);
  if (from.start !== to.start) return recountIds(to, out, 'gaps');
  return { items: finish(to, out), counter };
}

// "1.id" → message: IDs that aren't the list's (another prefix, or not its digits) and IDs
// an earlier item already has.
export function idProblems(list: IdList, items: unknown[]): Record<string, string> {
  const out: Record<string, string> = {};
  const first = new Map<string, number>();
  items.forEach((item, i) => {
    const id = isObject(item) ? item[list.field] : undefined;
    if (typeof id !== 'string' || id === '') return;
    if (idNumber(list, id) === null) out[`${i}.${list.field}`] = `Should look like ${formatId(list, list.start)}`;
    else if (first.has(id)) out[`${i}.${list.field}`] = `Already used by item ${first.get(id)! + 1}`;
    else first.set(id, i);
  });
  return out;
}

// "0.parent" → message: a Parent ID no item has, the item's own ID, or one that makes a loop
// (named from the item: "CAD-1 → CAD-3 → CAD-2 → CAD-1").
export function parentProblems(list: IdList, items: unknown[]): Record<string, string> {
  const out: Record<string, string> = {};
  if (!list.parent) return out;
  const parentOf = new Map<string, unknown>();
  items.forEach(item => {
    const id = isObject(item) ? item[list.field] : undefined;
    if (typeof id === 'string' && id !== '' && !parentOf.has(id)) parentOf.set(id, (item as Item)[list.parent!]);
  });
  items.forEach((item, i) => {
    if (!isObject(item)) return;
    const parent = item[list.parent!];
    const id = item[list.field];
    if (typeof parent !== 'string' || parent === '') return;
    const at = `${i}.${list.parent}`;
    if (parent === id) { out[at] = 'An item can’t be its own parent'; return; }
    if (!parentOf.has(parent)) { out[at] = `No item has the ID ${parent}`; return; }
    if (typeof id !== 'string' || id === '') return;
    const path = [id];
    const seen = new Set<string>();
    let cur: unknown = parent;
    while (typeof cur === 'string' && parentOf.has(cur) && !seen.has(cur)) {
      path.push(cur);
      if (cur === id) { out[at] = `This makes a loop: ${path.join(' → ')}`; return; }
      seen.add(cur);
      cur = parentOf.get(cur);
    }
  });
  return out;
}

// ── Whole entries ────────────────────────────────────────────────────────────

const getAt = (values: unknown, path: string[]): unknown =>
  path.reduce<unknown>((v, k) => (isObject(v) ? v[k] : undefined), values);

function setAt(values: Item, path: string[], value: unknown): Item {
  const [k, ...rest] = path;
  if (rest.length === 0) return { ...values, [k!]: value };
  const inner = values[k!];
  return { ...values, [k!]: setAt(isObject(inner) ? inner : {}, rest, value) };
}

// Numbers the items of every list with an Auto ID in `values` (a resolved schema's; any
// input: what isn't a list is left alone), from the entry's counters. Returns new values and
// the counters to store.
export function assignEntryIds(schema: FieldDef[], values: unknown, counters: IdCounters = {}): { values: unknown; counters: IdCounters } {
  if (!isObject(values)) return { values, counters };
  let out: Item = values;
  const next: IdCounters = {};
  for (const { key, path, list } of idListsOf(schema)) {
    const items = getAt(out, path);
    if (!Array.isArray(items)) {
      if (counters[key] !== undefined) next[key] = counters[key]!;
      continue;
    }
    const r = assignIds(list, items, counters[key]);
    out = setAt(out, path, r.items);
    next[key] = r.counter;
  }
  return { values: out, counters: next };
}

// One list's items numbered again (recountIds), with the counter to store. Null when `key`
// isn't a list with an Auto ID.
export function recountEntryIds(schema: FieldDef[], values: Item, key: string, mode: RecountOrder): { values: Item; counter: number } | null {
  const found = idListsOf(schema).find(l => l.key === key);
  if (!found) return null;
  const items = getAt(values, found.path);
  const r = recountIds(found.list, Array.isArray(items) ? items : [], mode);
  return { values: Array.isArray(items) ? setAt(values, found.path, r.items) : values, counter: r.counter };
}

// After a content type save: the entry's lists with the new schema's settings. A list that
// now has an Auto ID numbers its items; new prefix or digits rewrite the IDs, a new start
// number renumbers them; Parent ID and Child IDs fields added are filled in.
export function rewriteEntryIds(before: FieldDef[], after: FieldDef[], values: Item, counters: IdCounters = {}): { values: Item; counters: IdCounters } {
  const old = new Map(idListsOf(before).map(l => [l.key, l.list]));
  let out = values;
  const next: IdCounters = { ...counters };
  for (const { key, path, list } of idListsOf(after)) {
    const from = old.get(key);
    if (from && JSON.stringify(from) === JSON.stringify(list)) continue;
    const items = getAt(out, path);
    if (!Array.isArray(items)) continue;
    const r = from ? rewriteIds(from, list, items, counters[key]) : assignIds(list, items);
    out = setAt(out, path, r.items);
    if (r.counter !== undefined) next[key] = r.counter;
  }
  return { values: out, counters: next };
}
