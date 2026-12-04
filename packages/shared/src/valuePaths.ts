// Entry paths ('contacts.2.email', the keys entryErrors() and the document editor use):
// what they point at in a schema, and reading and setting the value there.
import type { EntryValues } from './entries';
import { BLOCK_KEY, type FieldDef } from './fields';

// What the document editor's panel edits for a path: one field (within the object at
// `parentPath`, '' for the entry), or one item of a list of groups or blocks with its fields.
export type PathTarget =
  | { kind: 'field'; path: string; field: FieldDef; parentPath: string }
  | { kind: 'item'; path: string; field: FieldDef; index: number; fields: FieldDef[] };

export interface PathCrumb { label: string; path: string }

const isIndex = (s: string) => /^\d+$/.test(s);
const asObject = (v: unknown): EntryValues => (v && typeof v === 'object' && !Array.isArray(v) ? (v as EntryValues) : {});

// The target at `path`, and the way to it (each step a target of its own). An item of a
// list of plain values ('tags.1') is its list: the list is what has a control. Null when
// the path doesn't match the schema (or a list item that isn't there).
export function targetAt(schema: FieldDef[], values: EntryValues, path: string): { target: PathTarget; crumbs: PathCrumb[] } | null {
  const segs = path.split('.');
  let fields = schema;
  let value: unknown = values;
  let parentPath = '';
  let target: PathTarget | null = null;
  const crumbs: PathCrumb[] = [];
  for (let i = 0; i < segs.length; i++) {
    const uid = segs[i]!;
    const field = fields.find(f => f.uid === uid);
    if (!field || isIndex(uid)) return null;
    const fieldPath = parentPath ? `${parentPath}.${uid}` : uid;
    target = { kind: 'field', path: fieldPath, field, parentPath };
    crumbs.push({ label: field.displayName, path: fieldPath });
    value = asObject(value)[uid];
    const next = segs[i + 1];
    if (next !== undefined && isIndex(next)) {
      const list = Array.isArray(value) ? value : [];
      const index = Number(next);
      if (index >= list.length) return null;
      const item = list[index];
      const itemFields = field.type === 'group' ? field.fields
        : field.type === 'blocks' ? field.blocks.find(b => b.uid === asObject(item)[BLOCK_KEY])?.fields ?? null
        : null;
      if (!itemFields) return i + 2 === segs.length ? { target, crumbs } : null;   // a plain value: its list
      const itemPath = `${fieldPath}.${index}`;
      const blockName = field.type === 'blocks' ? field.blocks.find(b => b.uid === asObject(item)[BLOCK_KEY])?.displayName : undefined;
      target = { kind: 'item', path: itemPath, field, index, fields: itemFields };
      crumbs.push({ label: `${blockName ?? 'Item'} ${index + 1}`, path: itemPath });
      fields = itemFields;
      value = item;
      parentPath = itemPath;
      i++;
    } else if (field.type === 'group' && !field.multiple) {
      fields = field.fields;
      parentPath = fieldPath;
    } else if (next !== undefined) {
      return null;
    }
  }
  return target && { target, crumbs };
}

export function valueAt(values: EntryValues, path: string): unknown {
  if (path === '') return values;
  let v: unknown = values;
  for (const seg of path.split('.')) {
    if (Array.isArray(v) && isIndex(seg)) v = v[Number(seg)];
    else if (v && typeof v === 'object' && !Array.isArray(v)) v = (v as Record<string, unknown>)[seg];
    else return undefined;
  }
  return v;
}

// A copy of `values` with `value` at `path` (objects and lists on the way are copied, and
// missing objects made).
export function setValueAt(values: EntryValues, path: string, value: unknown): EntryValues {
  if (path === '') return asObject(value);
  const set = (container: unknown, segs: string[]): unknown => {
    const [seg, ...rest] = segs as [string, ...string[]];
    if (Array.isArray(container) && isIndex(seg)) {
      const copy = [...container];
      copy[Number(seg)] = rest.length ? set(copy[Number(seg)], rest) : value;
      return copy;
    }
    const obj = asObject(container);
    return { ...obj, [seg]: rest.length ? set(obj[seg], rest) : value };
  };
  return set(values, path.split('.')) as EntryValues;
}