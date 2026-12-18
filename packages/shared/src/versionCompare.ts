// Comparing two versions of an entry (the history's "Compare", GET /entries/:id/versions/compare
// and the Claude tools): what changed, field by field, as text the person can read.
//
// Groups are compared field by field ("Contact › Email"). Lists of groups and modular blocks
// are compared item by item, numbered from 1 ("Contacts › 2 › Email"); an item only one side
// has is added or removed as a whole, and so is a page whose block type changed. Every other
// field is one change, its values shown a line each. Values of fields no longer in the content
// type are compared too, under their uid. Empty values ('', null, [], missing) are all the same.
import { BLOCK_KEY, type BlockDef, type FieldDef } from './fields';
import type { EntryValues } from './entries';
import { richTextPlain } from './richText';
import { assetIdOf, captionOf } from './captions';
import { termLabel, type TaxonomyMap } from './taxonomies';

export const CHANGE_KINDS = ['changed', 'added', 'removed'] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

export interface VersionChange {
  path: string;     // uid path, list items by index: "contacts.0.email"
  label: string;    // "Contacts › 1 › Email"
  kind: ChangeKind;
  before: string;   // '' when there was nothing
  after: string;
  note?: string;    // when the text looks the same but the value isn't
}

// Names to show for ids: referenced entries' titles and files' names.
export interface ChangeNames {
  refs?: Record<string, string>;
  assets?: Record<string, string>;
  taxonomies?: TaxonomyMap;
}

export const NOT_TEXT_NOTE = 'Formatting, pictures or diagrams changed';

const SEP = ' › ';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

function same(a: unknown, b: unknown): boolean {
  if (isEmpty(a) && isEmpty(b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (isObject(a) && isObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every(k => same(a[k], b[k]));
  }
  return a === b;
}

// One value of a field (not a group) as text.
function oneText(field: FieldDef, value: unknown, names: ChangeNames): string {
  if (isEmpty(value)) return '';
  switch (field.type) {
    case 'select': return field.options.choices.find(c => c.value === value)?.label ?? String(value);
    case 'taxonomy': return termLabel(names.taxonomies?.[field.taxonomy]?.terms, String(value));
    case 'boolean': return value === true ? 'Yes' : value === false ? 'No' : String(value);
    case 'reference': return names.refs?.[String(value)] ?? 'Missing entry';
    case 'asset': return withCaption(names.assets?.[assetIdOf(value) ?? ''] ?? 'Missing file', value);
    case 'rich_text': return richTextPlain(value);
    case 'diagram': return withCaption('Diagram', value);
    case 'table': {
      if (!isObject(value)) return '';
      const rows = [value.header, ...(Array.isArray(value.rows) ? value.rows : [])];
      return rows.filter(Array.isArray).map(r => (r as unknown[]).join(' | ')).join('\n');
    }
    default: return rawText(value);
  }
}

// A picture's name, and its caption when it has one.
function withCaption(name: string, value: unknown): string {
  const caption = captionOf(value);
  return caption ? `${name} — ${caption}` : name;
}

function rawText(value: unknown): string {
  if (isEmpty(value)) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

// A whole value as text: several values a line each; a group's fields "Name: value" a line each.
function valueText(field: FieldDef, value: unknown, names: ChangeNames): string {
  if (isEmpty(value)) return '';
  if (field.type === 'group') {
    const items = field.multiple ? (Array.isArray(value) ? value : []) : [value];
    return items.map(item => groupText(field.fields, item, names)).join('\n');
  }
  if (field.type === 'blocks') return (Array.isArray(value) ? value : []).map(item => blockText(field.blocks, item, names)).join('\n');
  const items = Array.isArray(value) && field.multiple ? value : [value];
  return items.map(v => oneText(field, v, names)).filter(s => s !== '').join('\n');
}

function groupText(fields: FieldDef[], item: unknown, names: ChangeNames): string {
  if (!isObject(item)) return '';
  return fields
    .map(f => [f.displayName, valueText(f, item[f.uid], names)] as const)
    .filter(([, text]) => text !== '')
    .map(([name, text]) => `${name}: ${text}`)
    .join('\n');
}

function blockText(blocks: BlockDef[], item: unknown, names: ChangeNames): string {
  if (!isObject(item)) return '';
  const def = blocks.find(b => b.uid === item[BLOCK_KEY]);
  if (!def) return rawText(item);
  const inside = groupText(def.fields, item, names);
  return inside ? `${def.displayName}\n${inside}` : def.displayName;
}

function change(path: string, label: string, before: string, after: string, beforeValue: unknown, afterValue: unknown): VersionChange {
  const kind: ChangeKind = isEmpty(beforeValue) ? 'added' : isEmpty(afterValue) ? 'removed' : 'changed';
  return { path, label, kind, before, after, ...(kind === 'changed' && before === after && { note: NOT_TEXT_NOTE }) };
}

function compareFields(fields: FieldDef[], before: Record<string, unknown>, after: Record<string, unknown>, path: string, label: string, names: ChangeNames, out: VersionChange[]) {
  for (const f of fields) {
    compareField(f, before[f.uid], after[f.uid], path ? `${path}.${f.uid}` : f.uid, label ? `${label}${SEP}${f.displayName}` : f.displayName, names, out);
  }
}

function compareField(f: FieldDef, a: unknown, b: unknown, path: string, label: string, names: ChangeNames, out: VersionChange[]) {
  if (same(a, b)) return;
  if (f.type === 'group' && !f.multiple && isObject(a) && isObject(b)) {
    compareFields(f.fields, a, b, path, label, names, out);
  } else if ((f.type === 'group' && f.multiple) || f.type === 'blocks') {
    compareList(f, Array.isArray(a) ? a : [], Array.isArray(b) ? b : [], path, label, names, out);
  } else {
    out.push(change(path, label, valueText(f, a, names), valueText(f, b, names), a, b));
  }
}

// Lists of groups and modular blocks, item by item.
function compareList(f: FieldDef, a: unknown[], b: unknown[], path: string, label: string, names: ChangeNames, out: VersionChange[]) {
  const blocks = f.type === 'blocks' ? f.blocks : null;
  const fieldsOf = (item: unknown): { fields: FieldDef[]; name?: string } | null => {
    if (!isObject(item)) return null;
    if (!blocks) return f.type === 'group' ? { fields: f.fields } : null;
    const def = blocks.find(d => d.uid === item[BLOCK_KEY]);
    return def ? { fields: def.fields, name: def.displayName } : null;
  };
  const text = (item: unknown) => (blocks ? blockText(blocks, item, names) : f.type === 'group' ? groupText(f.fields, item, names) : rawText(item));

  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    if (same(x, y)) continue;
    const at = `${path}.${i}`;
    const number = `${label}${SEP}${i + 1}`;
    const dx = fieldsOf(x);
    const dy = fieldsOf(y);
    const sameKind = dx && dy && (!blocks || (x as Record<string, unknown>)[BLOCK_KEY] === (y as Record<string, unknown>)[BLOCK_KEY]);
    if (sameKind) {
      compareFields(dx.fields, x as Record<string, unknown>, y as Record<string, unknown>, at, dx.name ? `${number} (${dx.name})` : number, names, out);
    } else {
      // Only one side has the item, or a page's block type changed: the whole item.
      const one = isEmpty(x) ? dy : isEmpty(y) ? dx : null;
      out.push(change(at, one?.name ? `${number} (${one.name})` : number, text(x), text(y), x, y));
    }
  }
}

// What changed from `before` to `after` (both an entry's `fields`), in the order of the
// schema (resolved: global fields as groups), then values of fields the schema no longer has.
export function compareValues(schema: FieldDef[], before: EntryValues, after: EntryValues, names: ChangeNames = {}): VersionChange[] {
  const a = isObject(before) ? before : {};
  const b = isObject(after) ? after : {};
  const out: VersionChange[] = [];
  compareFields(schema, a, b, '', '', names, out);
  const known = new Set(schema.map(f => f.uid));
  const hidden = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => !known.has(k));
  for (const uid of hidden) {
    if (!same(a[uid], b[uid])) out.push(change(uid, `${uid} (no longer in the content type)`, rawText(a[uid]), rawText(b[uid]), a[uid], b[uid]));
  }
  return out;
}

export function changeCounts(changes: VersionChange[]): Record<ChangeKind, number> {
  const counts: Record<ChangeKind, number> = { changed: 0, added: 0, removed: 0 };
  for (const c of changes) counts[c.kind]++;
  return counts;
}

// "2 changed, 1 added" or "No changes".
export function changeSummary(changes: VersionChange[]): string {
  const counts = changeCounts(changes);
  const parts = CHANGE_KINDS.filter(k => counts[k]).map(k => `${counts[k]} ${k}`);
  return parts.length ? parts.join(', ') : 'No changes';
}
