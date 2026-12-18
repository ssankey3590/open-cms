// Full-text search of entries (docs/design.md §4 "Finding entries"): the entries list's
// search (`q`) matches an entry's title or the text of its text fields. Every save stores
// those texts with the entry (`search`, a part per value, labelled with the field's name), so
// the list can search them with one query and say where it found the words.
import { BLOCK_KEY, type FieldDef } from './fields';
import { richTextPlain } from './richText';
import { termLabel, type TaxonomyMap } from './taxonomies';

export interface SearchPart {
  field: string;            // the field's name, "Group › Field" inside groups and pages
  text: string;
}

export const SEARCH_LIMITS = {
  maxChars: 100_000,        // of all the parts together; the rest isn't searched
  excerptChars: 120,
} as const;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

function tableText(v: unknown): string {
  if (!isObject(v) || !Array.isArray(v.header) || !Array.isArray(v.rows)) return '';
  return [v.header, ...v.rows].filter(Array.isArray).map(row => row.filter(c => typeof c === 'string').join(' ').trim()).filter(Boolean).join('\n');
}

// The text of each value of the schema's text fields (single-line, multi-line, rich text and
// tables, and Auto IDs; through groups and blocks), then of each translation's. Numbers, choices, dates,
// references and files aren't text anyone reads as words, so they aren't searched.
export function searchParts(schema: FieldDef[], fields: Record<string, unknown>, translations?: Record<string, Record<string, unknown>>, taxonomies: TaxonomyMap = {}): SearchPart[] {
  const parts: SearchPart[] = [];
  let room: number = SEARCH_LIMITS.maxChars;
  const add = (field: string, text: string) => {
    const t = text.trim();
    if (!t || room <= 0) return;
    parts.push({ field, text: t.slice(0, room) });
    room -= t.length;
  };
  const walk = (defs: FieldDef[], values: Record<string, unknown>, prefix: string, suffix = '') => {
    for (const f of defs) {
      const label = `${prefix}${f.displayName}`;
      const value = values[f.uid];
      if (f.type === 'text' || f.type === 'multiline' || f.type === 'auto_id') list(value).forEach(v => typeof v === 'string' && add(label + suffix, v));
      else if (f.type === 'taxonomy') {
        const terms = taxonomies[f.taxonomy]?.terms;
        list(value).forEach(v => typeof v === 'string' && add(label + suffix, termLabel(terms, v)));
      }
      else if (f.type === 'rich_text') add(label + suffix, richTextPlain(value));
      else if (f.type === 'table') add(label + suffix, tableText(value));
      else if (f.type === 'group') list(value).forEach(v => isObject(v) && walk(f.fields, v, `${label} › `, suffix));
      else if (f.type === 'blocks') {
        list(value).forEach(item => {
          const block = isObject(item) ? f.blocks.find(b => b.uid === item[BLOCK_KEY]) : undefined;
          if (block && isObject(item)) walk(block.fields, item, `${label} › ${block.displayName} › `, suffix);
        });
      }
    }
  };
  walk(schema, fields, '');
  const localized = schema.filter(f => f.localized);
  for (const [code, values] of Object.entries(translations ?? {})) if (isObject(values)) walk(localized, values, '', ` (${code})`);
  return parts;
}

const fold = (s: string) => s.normalize('NFC').toLowerCase();

// The first part holding `q` (without case or Unicode form), shortened to the words around it.
export function searchExcerpt(parts: SearchPart[] | undefined, q: string): SearchPart | null {
  const needle = fold(q.trim());
  if (!needle) return null;
  for (const part of parts ?? []) {
    const text = part.text.normalize('NFC').replace(/\s+/g, ' ');
    const at = fold(text).indexOf(needle);
    if (at < 0) continue;
    const max = SEARCH_LIMITS.excerptChars;
    if (text.length <= max) return { field: part.field, text };
    const start = Math.max(0, Math.min(at - Math.floor((max - needle.length) / 3), text.length - max));
    const end = start + max;
    return { field: part.field, text: `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}` };
  }
  return null;
}

// Changes whenever what searchParts collects could change (a text field added, removed,
// renamed, moved or of another type), so a content type save knows to rebuild the parts.
export function searchSignature(schema: FieldDef[]): string {
  const walk = (defs: FieldDef[]): string => defs.map(f => {
    if (f.type === 'group') return `${f.uid}:${f.displayName}{${walk(f.fields)}}`;
    if (f.type === 'blocks') return `${f.uid}:${f.displayName}[${f.blocks.map(b => `${b.uid}:${b.displayName}{${walk(b.fields)}}`).join(';')}]`;
    if (f.type === 'text' || f.type === 'multiline' || f.type === 'rich_text' || f.type === 'table' || f.type === 'auto_id') return `${f.uid}:${f.type}:${f.displayName}${f.localized ? ':l' : ''}`;
    if (f.type === 'taxonomy') return `${f.uid}:taxonomy:${f.taxonomy}:${f.displayName}${f.localized ? ':l' : ''}`;
    return '';
  }).filter(Boolean).join(',');
  return walk(schema);
}
