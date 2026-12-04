// Uploaded Word templates: a .docx with {{placeholders}}, filled on the server by
// docxtemplater. This module doesn't need that library: it builds the data a template
// is filled with, reads one placeholder's value (the server's parser uses it), lists
// the placeholders a content type offers (the editor's guide and the starter file),
// and warns about placeholders that match no field.
//
//   {{title}}                          a value (lists print as "a, b"; checkboxes as Yes/No)
//   {{specs.weight}}                   inside a group
//   {{#contacts}}{{email}}{{/contacts}}  repeat for each item of a list or group
//   {{#tags}}{{.}}{{/tags}}            each value of a list
//   {{#featured}}…{{/featured}}        only when filled in / checked; {{^featured}}…{{/featured}} when not
//   {{#state=Live}}…{{/state=Live}}    only when the value (a choice's label) is exactly that
//   {{#sections}}{{#$block=quote}}{{text}}{{/$block=quote}}{{/sections}}  modular blocks
//   {{flow}}                          a diagram field's picture (the server puts it in place);
//                                       rich text prints as plain text, its diagrams as pictures
//   {{#budget.rows}}{{c1}} {{c2}}{{/budget.rows}}  a table field's rows (in a Word table row,
//                                       a row each); {{#cells}}{{.}}{{/cells}} each cell,
//                                       {{#budget.header}}{{.}}{{/budget.header}} each column name
import { formatValue, type ReferenceTitles } from './document';
import { BLOCK_KEY, type FieldDef } from './fields';
import { isTableEmpty, isTableValue } from './tables';
import { isDiagramValue } from './diagrams';
import { richTextPlain } from './richText';
import type { TemplateIssue } from './templates';

export const DOCX_DELIMITERS = { start: '{{', end: '}}' } as const;

// Values every template can use, besides the fields.
export const DOCX_SYSTEM_TAGS: Record<string, string> = {
  $title: 'The entry’s title',
  $locale: 'The language code of the values',
  $date: 'The date of the export (YYYY-MM-DD)',
};
// Inside a blocks loop: the block type's uid.
export const DOCX_BLOCK_TAG = '$block';

// A placeholder as the compiled template has it: loops hold the tags inside them.
export interface DocxTag {
  tag: string;
  loop: boolean;
  inverted?: boolean;
  children: DocxTag[];
}

type Data = Record<string, unknown>;
const isObject = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v);
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

// Reads `tag` in one scope (docxtemplater tries the innermost scope first, then the
// outer ones): "." is the scope itself, "a.b" a path, "a.b=x" whether it equals x.
// Undefined means "not here". Only the data's own keys are read.
export function readTag(tag: string, scope: unknown): unknown {
  if (tag === '.') return scope;
  const eq = tag.indexOf('=');
  const path = (eq > 0 ? tag.slice(0, eq) : tag).trim();
  let v: unknown = scope;
  for (const key of path.split('.')) {
    if (!isObject(v) || !Object.hasOwn(v, key)) return undefined;
    v = v[key];
  }
  if (eq > 0) return v === undefined ? undefined : String(v ?? '') === tag.slice(eq + 1).trim();
  return v;
}

// How a value prints in a plain placeholder (not a loop or a condition).
export function printTag(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (Array.isArray(v)) return v.filter(x => typeof x === 'string' || typeof x === 'number').join(', ');
  if (typeof v === 'object') return '';
  return String(v);
}

// The data a template is filled with: field values as text (choices by label, links
// and files by title, rich text as plain text), checkboxes as booleans, lists as lists,
// groups and blocks as objects, tables as { header, rows: [{ cells, c1, c2 … }] } (null
// when empty). `schema` has global fields resolved. `leaf` can fill single values its
// own way (Markdown templates: pictures and rich text); undefined leaves them to this.
export type DataLeaf = (field: FieldDef, value: unknown) => unknown;

export function docxData(schema: FieldDef[], values: Data, refs: ReferenceTitles, system: { title: string; locale: string; date: string }, leaf?: DataLeaf): Data {
  return { ...fields(schema, values, refs, leaf), $title: system.title, $locale: system.locale, $date: system.date };
}

function fields(schema: FieldDef[], values: Data, refs: ReferenceTitles, leaf?: DataLeaf): Data {
  return Object.fromEntries(schema.map(f => [f.uid, value(f, values[f.uid], refs, leaf)]));
}

function value(f: FieldDef, v: unknown, refs: ReferenceTitles, leaf?: DataLeaf): unknown {
  if (f.type === 'blocks') {
    return asList(v).filter(isObject).map(item => {
      const type = f.blocks.find(b => b.uid === item[BLOCK_KEY]);
      return { ...(type ? fields(type.fields, item, refs, leaf) : {}), [DOCX_BLOCK_TAG]: String(item[BLOCK_KEY] ?? '') };
    });
  }
  if (f.multiple) return asList(v).map(x => one(f, x, refs, leaf)).filter(x => x !== '' && x !== null);
  return one(f, v, refs, leaf);
}

// What a diagram placeholder is filled with: a marker naming the render, which the
// server replaces with the picture once the template is filled (docxtemplater's free
// core can't insert images itself).
export const diagramMarker = (id: string) => `\uE000opencms-diagram:${id}\uE001`;
export const DIAGRAM_MARKER = /\uE000opencms-diagram:([a-f0-9]{64})\uE001/g;

function one(f: FieldDef, v: unknown, refs: ReferenceTitles, leaf?: DataLeaf): unknown {
  const own = leaf?.(f, v);
  if (own !== undefined) return own;
  if (f.type === 'diagram') return isDiagramValue(v) && v.id ? diagramMarker(v.id) : '';
  if (f.type === 'group') return isObject(v) ? fields(f.fields, v, refs, leaf) : null;
  if (f.type === 'table') {
    if (!isTableValue(v) || isTableEmpty(v)) return null;
    const rows = v.rows.filter(r => r.some(c => c.trim() !== ''));
    return {
      header: [...v.header],
      rows: rows.map(r => ({ cells: v.header.map((_, i) => r[i] ?? ''), ...Object.fromEntries(v.header.map((_, i) => [`c${i + 1}`, r[i] ?? ''])) })),
    };
  }
  if (f.type === 'boolean') return v === true;
  // Rich text's diagrams get a line of their own, with the marker for their picture.
  if (f.type === 'rich_text') return richTextPlain(v, { diagram: diagramMarker });
  return formatValue(v, { ...f, multiple: false } as FieldDef, refs);
}

// ── The guide: what a content type's template can use ───────────────────────

export interface DocxGuideLine {
  text: string;     // e.g. "Title: {{title}}", or a loop's "{{#contacts}}"
  depth: number;    // nesting, for indenting
}

// Every field as a placeholder, nested loops for lists, groups and blocks. The starter
// file has these lines as its paragraphs, so it fills in as it is.
export function docxGuide(title: string, schema: FieldDef[]): DocxGuideLine[] {
  const lines: DocxGuideLine[] = [{ text: `${title}: {{$title}}`, depth: 0 }];
  const walk = (list: FieldDef[], depth: number, prefix: string) => {
    for (const f of list) {
      const label = f.displayName;
      if (f.type === 'blocks') {
        lines.push({ text: `{{#${prefix}${f.uid}}}`, depth });
        for (const b of f.blocks) {
          lines.push({ text: `{{#${DOCX_BLOCK_TAG}=${b.uid}}}`, depth: depth + 1 });
          lines.push({ text: `${b.displayName}`, depth: depth + 2 });
          walk(b.fields, depth + 2, '');
          lines.push({ text: `{{/${DOCX_BLOCK_TAG}=${b.uid}}}`, depth: depth + 1 });
        }
        lines.push({ text: `{{/${prefix}${f.uid}}}`, depth });
      } else if (f.type === 'table') {
        const columns = f.options?.columns;
        lines.push({ text: `${label}:`, depth });
        if (columns) lines.push({ text: columns.join(' | '), depth });
        lines.push(
          { text: `{{#${prefix}${f.uid}.rows}}`, depth },
          { text: columns ? columns.map((_, i) => `{{c${i + 1}}}`).join(' | ') : '{{#cells}}{{.}} | {{/cells}}', depth: depth + 1 },
          { text: `{{/${prefix}${f.uid}.rows}}`, depth },
        );
      } else if (f.type === 'diagram') {
        // On its own line: the picture takes the placeholder's place.
        lines.push({ text: `${label}:`, depth }, { text: `{{${prefix}${f.uid}}}`, depth });
      } else if (f.type === 'group' && f.multiple) {
        lines.push({ text: `${label}:`, depth }, { text: `{{#${prefix}${f.uid}}}`, depth });
        walk(f.fields, depth + 1, '');
        lines.push({ text: `{{/${prefix}${f.uid}}}`, depth });
      } else if (f.type === 'group') {
        walk(f.fields, depth, `${prefix}${f.uid}.`);
      } else if (f.multiple) {
        lines.push({ text: `${label}:`, depth }, { text: `{{#${prefix}${f.uid}}}`, depth }, { text: '• {{.}}', depth: depth + 1 }, { text: `{{/${prefix}${f.uid}}}`, depth });
      } else {
        lines.push({ text: `${label}: {{${prefix}${f.uid}}}`, depth });
      }
    }
  };
  walk(schema, 0, '');
  return lines;
}

// ── Checking a template's placeholders ───────────────────────────────────────

// row: inside a loop over a table's rows, where cells and c1, c2 … are the row's.
interface Scope { fields: FieldDef[]; blocks: boolean; item: boolean; row?: boolean }

// A table field's parts that loops go over: its rows, and its header (a list of names,
// like a row's cells).
const TABLE_PARTS = ['rows', 'header'];

// Warnings, not errors: like block templates, a placeholder for a removed field prints nothing.
export function checkDocxTags(tags: DocxTag[], schema: FieldDef[]): TemplateIssue[] {
  const warnings = new Map<string, TemplateIssue>();
  const warn = (tag: string, message: string) => warnings.set(tag, { path: [], message });

  // The field a path names, looking in the innermost scope first.
  const lookup = (path: string, scopes: Scope[]): FieldDef | 'system' | 'rows' | 'cells' | null => {
    const [first, ...rest] = path.split('.');
    if (rest.length === 0 && first! in DOCX_SYSTEM_TAGS) return 'system';
    if (rest.length === 0 && first === DOCX_BLOCK_TAG && scopes.some(s => s.blocks)) return 'system';
    if (rest.length === 0 && scopes.some(s => s.row) && (first === 'cells' || /^c\d+$/.test(first!))) return first === 'cells' ? 'cells' : 'system';
    for (const scope of [...scopes].reverse()) {
      let f: FieldDef | undefined = scope.fields.find(x => x.uid === first);
      for (const [i, part] of rest.entries()) {
        if (f?.type === 'table' && i === rest.length - 1 && TABLE_PARTS.includes(part)) return part === 'rows' ? 'rows' : 'cells';
        f = f?.type === 'group' ? f.fields.find(x => x.uid === part) : undefined;
      }
      if (f) return f;
    }
    return null;
  };

  const walk = (list: DocxTag[], scopes: Scope[]) => {
    for (const t of list) {
      const name = t.tag.trim();
      let inner = scopes;
      if (name === '.') {
        if (!scopes.some(s => s.item)) warn(name, '{{.}} only works inside a loop over a list');
      } else {
        const test = name.includes('=');
        const f = lookup(name.split('=')[0]!.trim(), scopes);
        if (!f) warn(name, `{{${name}}} doesn't match a field`);
        else if (t.loop && !test && f === 'rows') inner = [...scopes, { fields: [], blocks: false, item: false, row: true }];
        else if (t.loop && !test && f === 'cells') inner = [...scopes, { fields: [], blocks: false, item: true }];
        else if (t.loop && !test && f !== 'system' && f !== 'rows' && f !== 'cells') {
          if (f.type === 'blocks') inner = [...scopes, { fields: f.blocks.flatMap(b => b.fields), blocks: true, item: false }];
          else if (f.type === 'group') inner = [...scopes, { fields: f.fields, blocks: false, item: false }];
          else if (f.multiple) inner = [...scopes, { fields: [], blocks: false, item: true }];
        }
      }
      walk(t.children, inner);
    }
  };
  walk(tags, [{ fields: schema, blocks: false, item: false }]);
  return [...warnings.values()];
}