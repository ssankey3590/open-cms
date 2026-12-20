// TypeScript types for delivery clients, generated from a project's content model.
// They describe what the Delivery API returns: published entries (fully validated, so
// required fields are filled in), with assets expanded to objects and references as
// ids, or as the linked entries when the request `include`s them.
// Entries published before a field was added or made required can lack it until
// they're published again.
import { BLOCK_KEY, type FieldDef } from './fields';
import type { TaxonomyTerm } from './taxonomies';

export interface TypegenSchema {
  uid: string;
  title: string;
  description?: string;
  singleton?: boolean;
  schema: FieldDef[];          // unresolved: global fields become named types
}

export interface TypegenTaxonomy {
  uid: string;
  name: string;
  description?: string;
  terms: TaxonomyTerm[];
}

export interface TypegenInput {
  project: string;
  contentTypes: TypegenSchema[];
  globalFields: TypegenSchema[];
  locales: string[];
  taxonomies?: TypegenTaxonomy[];
}

// Names the generated file declares itself; content types and global fields get others.
const FIXED_NAMES = [
  'Entry', 'Reference', 'Asset', 'Table', 'Diagram', 'DiagramImage', 'RichText', 'RichTextBlock', 'RichTextInline', 'RichTextMark', 'RichTextListItem', 'RichTextTableCell', 'RichTextTableRow',
  'TaxonomyTerm', 'Taxonomy', 'TaxonomiesResponse', 'TaxonomyResponse',
  'SyncEntryItem', 'SyncDeletedEntryItem', 'SyncItem', 'SyncResponse',
  'EntryTypes', 'ContentTypeUid', 'SingletonContentTypeUid', 'Locale', 'EntriesResponse', 'EntryResponse',
];

const PRELUDE = `/** A published entry, as the Delivery API returns it. */
export interface Entry<C extends string = string, F = Record<string, unknown>> {
  id: string;
  contentType: C;
  title: string;
  version: number;
  /** ISO 8601 */
  publishedAt: string;
  /** The locale of \`fields\` (entries asked for; not set on included ones). */
  locale?: string;
  fields: F;
}

/** A reference: the linked entry's id, or the entry itself when the request \`include\`s the field. */
export type Reference<T> = string | T;

export interface Asset {
  id: string;
  filename: string;
  title: string;
  alt: string;
  contentType: string;
  kind: 'image' | 'video' | 'audio' | 'document';
  /** Bytes */
  size: number;
  /** Images only, in pixels */
  width?: number;
  height?: number;
  /** Normalized 0..1 focal point for fit=cover cropping (images only). */
  focalPoint?: { x: number; y: number };
  /** Lowercased tags for filtering and organizing assets. */
  tags?: string[];
  copyright?: string;
  credit?: string;
  /** Public URL; add ?w=, ?h=, ?fit=, ?format=, ?fp=x,y to resize or convert images. */
  url: string;
  /** The caption the entry gives the file, printed under the picture ('' when none). */
  caption: string;
}

/** A draw.io diagram: its XML, and the rendered picture (null if it couldn't be drawn). */
export interface Diagram {
  xml: string;
  /** Printed under the picture ('' when none). */
  caption: string;
  image: DiagramImage | null;
}

/** A diagram's rendered PNG (2× its width and height, for sharp printing). The URL changes when the diagram does. */
export interface DiagramImage {
  url: string;
  width: number;
  height: number;
}

/** A table: column names, and rows with a cell per column. */
export interface Table {
  header: string[];
  rows: string[][];
}

export type RichTextMark =
  | { type: 'bold' | 'italic' | 'underline' | 'strike' | 'code' }
  | { type: 'link'; attrs: { href: string } };

export type RichTextInline =
  | { type: 'text'; text: string; marks?: RichTextMark[] }
  | { type: 'hardBreak' };

export interface RichTextListItem {
  type: 'listItem';
  content: RichTextBlock[];
}

export interface RichTextTableCell {
  type: 'tableHeader' | 'tableCell';
  content: RichTextBlock[];
}

export interface RichTextTableRow {
  type: 'tableRow';
  content: RichTextTableCell[];
}

export type RichTextBlock =
  | { type: 'paragraph'; content?: RichTextInline[] }
  | { type: 'heading'; attrs: { level: 2 | 3 | 4 }; content?: RichTextInline[] }
  | { type: 'bulletList'; content: RichTextListItem[] }
  | { type: 'orderedList'; attrs: { start: number }; content: RichTextListItem[] }
  | { type: 'blockquote'; content: RichTextBlock[] }
  | { type: 'codeBlock'; attrs?: { language?: string }; content?: { type: 'text'; text: string }[] }
  | { type: 'table'; content: RichTextTableRow[] }
  | { type: 'embeddedEntry'; attrs: { entryId: string; contentTypeUid?: string; title?: string } }
  | { type: 'image'; attrs: { assetId: string; alt: string; caption?: string; url?: string; width?: number; height?: number } }
  /** A draw.io diagram, delivered like a diagram field's value. */
  | { type: 'diagram'; attrs: Diagram };

/** Rich text: a ProseMirror (TipTap) document. */
export interface RichText {
  type: 'doc';
  content: RichTextBlock[];
}

/** One term in a project taxonomy. */
export interface TaxonomyTerm {
  uid: string;
  name: string;
  parentUid?: string;
}

/** A project taxonomy returned by GET /v1/delivery/taxonomies. */
export interface Taxonomy {
  uid: string;
  name: string;
  description: string;
  terms: TaxonomyTerm[];
}

/** An upserted published entry returned by GET /v1/delivery/sync. */
export interface SyncEntryItem<C extends string = string, F = Record<string, unknown>> extends Entry<C, F> {
  type: 'entry';
}

/** A deleted or unpublished entry tombstone returned by GET /v1/delivery/sync. */
export interface SyncDeletedEntryItem {
  type: 'deleted_entry';
  id: string;
  contentType: string;
  /** ISO 8601 */
  deletedAt: string;
}

export type SyncItem<C extends string = string, F = Record<string, unknown>> =
  | SyncEntryItem<C, F>
  | SyncDeletedEntryItem;

/** GET /v1/delivery/sync */
export interface SyncResponse<C extends string = string, F = Record<string, unknown>> {
  items: SyncItem<C, F>[];
  nextPageToken?: string;
  syncToken: string;
  hasMore: boolean;
}`;

const pascal = (uid: string) => uid.split('_').filter(Boolean).map(p => p[0]!.toUpperCase() + p.slice(1)).join('');
// A single-quoted string literal: JSON's escapes, with the quotes swapped.
const literal = (s: string) => `'${JSON.stringify(s).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'`;
// Text from users that goes into a comment or a one-line header.
const commentText = (s: string) => s.replace(/\*\//g, '*\\/').replace(/\s+/g, ' ').trim();

export function generateTypes(input: TypegenInput): string {
  const taken = new Set(FIXED_NAMES);
  const unique = (name: string) => {
    let n = name;
    for (let i = 2; taken.has(n); i++) n = `${name}${i}`;
    taken.add(n);
    return n;
  };
  const byUid = <T extends TypegenSchema>(list: T[]) => [...list].sort((a, b) => a.uid.localeCompare(b.uid));
  const globals = new Map(byUid(input.globalFields).map(g => [g.uid, { def: g, name: unique(pascal(g.uid)) }]));
  const types = new Map(byUid(input.contentTypes).map(ct => {
    const base = pascal(ct.uid);
    return [ct.uid, { def: ct, entry: unique(`${base}Entry`), fields: unique(`${base}Fields`) }];
  }));

  // The value of one field (one item, for lists).
  const valueType = (f: FieldDef, indent: string): string => {
    switch (f.type) {
      case 'text':
      case 'multiline':
      case 'date':
      case 'taxonomy':
        return 'string';
      case 'number':
        return 'number';
      case 'boolean':
        return 'boolean';
      case 'select':
        return f.options.choices.length ? f.options.choices.map(c => literal(c.value)).join(' | ') : 'string';
      case 'reference': {
        const linked = f.refTo.map(u => types.get(u)?.entry).filter((n): n is string => !!n);
        return `Reference<${linked.length ? linked.join(' | ') : 'Entry'}>`;
      }
      case 'asset':
        return 'Asset';
      case 'rich_text':
        return 'RichText';
      case 'table':
        return 'Table';
      case 'diagram':
        return 'Diagram';
      case 'auto_id':
      case 'parent_id':
        return 'string';
      case 'child_ids':
        return 'string[]';
      case 'group':
        return objectType(f.fields, indent);
      case 'global_field':
        return globals.get(f.globalFieldUid)?.name ?? 'Record<string, unknown>';
      case 'blocks': {
        if (f.blocks.length === 0) return 'never';
        const items = f.blocks.map(b => objectType(b.fields, `${indent}  `, `${BLOCK_KEY}: ${literal(b.uid)};`));
        return `(\n${items.map(i => `${indent}  | ${i}`).join('\n')}\n${indent})`;
      }
    }
  };

  // A field as a property: whether it can be missing, and its full type.
  const property = (f: FieldDef, indent: string): { optional: boolean; type: string } => {
    const v = valueType(f, indent);
    const required = !!f.required;
    if (f.type === 'blocks' || f.multiple) {
      const list = f.type === 'select' && f.options.choices.length > 1 ? `(${v})[]` : `${v}[]`;
      // Asset lists are always there in delivery responses (expanded, possibly empty).
      return { optional: !required && f.type !== 'asset', type: list };
    }
    switch (f.type) {
      case 'asset': return { optional: false, type: required ? v : `${v} | null` };
      case 'boolean':
      case 'group':
      case 'global_field': return { optional: !required, type: v };
      case 'rich_text':
      case 'table':
      case 'diagram': return { optional: !required, type: required ? v : `${v} | null` };
      // An included entry that isn't published in the environment is null.
      case 'reference': return { optional: !required, type: `${v} | null` };
      case 'select': return { optional: !required, type: required ? v : `${v} | '' | null` };
      default: return { optional: !required, type: required ? v : `${v} | null` };
    }
  };

  const doc = (f: FieldDef, indent: string) => {
    const text = commentText([f.displayName, f.helpText].filter(Boolean).join(': '));
    return text ? `${indent}/** ${text} */\n` : '';
  };

  function objectType(fields: FieldDef[], indent: string, first?: string): string {
    if (fields.length === 0 && !first) return 'Record<string, never>';
    const inner = `${indent}  `;
    const lines = fields.map(f => {
      const p = property(f, inner);
      return `${doc(f, inner)}${inner}${f.uid}${p.optional ? '?' : ''}: ${p.type};`;
    });
    return `{\n${[...(first ? [`${inner}${first}`] : []), ...lines].join('\n')}\n${indent}}`;
  }

  // An interface's body (an empty one can't be Record<string, never>).
  const body = (fields: FieldDef[]) => (fields.length ? objectType(fields, '') : '{}');

  const heading = (s: TypegenSchema) => {
    const text = commentText([s.title, s.description].filter(Boolean).join(': '));
    return text ? `/** ${text} */\n` : '';
  };

  const out: string[] = [
    `// Delivery API types for "${commentText(input.project)}", generated by OpenCMS from its content model.`,
    '// Don\'t edit: download them again when the content model changes.',
    '',
    PRELUDE,
    '',
    `export type Locale = ${input.locales.length ? input.locales.map(literal).join(' | ') : 'string'};`,
  ];
  for (const { def, name } of globals.values()) {
    out.push('', `${heading(def)}export interface ${name} ${body(def.schema)}`);
  }
  for (const { def, entry, fields } of types.values()) {
    out.push(
      '',
      `${heading(def)}export interface ${fields} ${body(def.schema)}`,
      `export type ${entry} = Entry<${literal(def.uid)}, ${fields}>;`,
    );
  }
  out.push(
    '',
    '/** Entry types by content type uid. */',
    `export interface EntryTypes {${[...types.values()].map(t => `\n  ${t.def.uid}: ${t.entry};`).join('')}${types.size ? '\n' : ''}}`,
    '',
    'export type ContentTypeUid = keyof EntryTypes;',
    `export type SingletonContentTypeUid = ${[...types.values()].filter(t => t.def.singleton).map(t => literal(t.def.uid)).join(' | ') || 'never'};`,
    '',
    '/** GET /v1/delivery/content-types/:uid/entries */',
    'export interface EntriesResponse<C extends ContentTypeUid> {',
    '  entries: EntryTypes[C][];',
    '  /** With ?count=true */',
    '  count?: number;',
    '}',
    '',
    '/** GET /v1/delivery/content-types/:uid/entries/:id or GET /v1/delivery/content-types/:uid/singleton */',
    'export interface EntryResponse<C extends ContentTypeUid> {',
    '  entry: EntryTypes[C];',
    '}',
    '',
    '/** GET /v1/delivery/taxonomies */',
    'export interface TaxonomiesResponse {',
    '  taxonomies: Taxonomy[];',
    '}',
    '',
    '/** GET /v1/delivery/taxonomies/:uid */',
    'export interface TaxonomyResponse {',
    '  taxonomy: Taxonomy;',
    '}',
    '',
  );
  return out.join('\n');
}