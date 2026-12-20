// Validation and initial values for entry data, built from a content type's schema.
// The same validator runs in the form (as you type) and on the server (on save).
// Drafts are checked in `partial` mode: types and limits apply, but required fields
// may still be empty. Submitting for review needs the full check.
import { z } from 'zod/mini';
import {
  BLOCK_KEY,
  SCHEMA_LIMITS,
  UID_PATTERN,
  isValidDate,
  normalizeDateTime,
  resolveSchema,
  type FieldDef,
  type GlobalFieldMap,
  type TextFormat,
} from './fields';
import { slugify } from './org';
import { isRichTextEmpty, richTextDiagrams, richTextEmbeddedEntries, richTextImages, sanitizeRichText } from './richText';
import { isFieldVisible } from './showWhen';
import { TABLE_LIMITS, isTableEmpty, matchesColumns, type TableValue } from './tables';
import { DEFAULT_PATTERN_MESSAGE, matchesTextPattern } from './textPattern';
import { cleanDiagramValue, isDiagramValue, type DiagramValue } from './diagrams';
import { assetIdOf, cleanAssetValue } from './captions';
import { AUTO_ID_LIMITS, idListOf, idProblems, parentProblems } from './autoIds';

export type EntryValues = Record<string, unknown>;

// How a reference field stores the linked entry.
export const ENTRY_ID_PATTERN = /^[0-9a-f]{24}$/;

export interface EntryValidatorOptions {
  partial?: boolean;   // skip required checks (draft saves)
  // Drafts keep blocks of types the schema no longer has only when their type is in this set
  // (the types of the blocks the entry already holds: `blockTypesIn` its saved values), so a
  // save can't bring in a made-up one. Without it, any such block is kept: the browser's own
  // check leaves that to the server.
  keptBlockTypes?: ReadonlySet<string>;
}

// The types of every block anywhere in `values` (by BLOCK_KEY), whatever the schema says.
export function blockTypesIn(values: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(values)) values.forEach(v => blockTypesIn(v, out));
  else if (isPlainObject(values)) {
    if (typeof values[BLOCK_KEY] === 'string') out.add(values[BLOCK_KEY]);
    Object.values(values).forEach(v => blockTypesIn(v, out));
  }
  return out;
}

// The fixed formats; 'regex' checks the field's own pattern (textPattern.ts).
const FORMAT_CHECKS: Record<Exclude<TextFormat, 'regex'>, { test: (v: string) => boolean; message: string }> = {
  email: { test: v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), message: 'Enter a valid email address' },
  // A pattern rather than URL(): this package has neither DOM nor Node types.
  url: { test: v => /^https?:\/\/[^\s/?#.]+(\.[^\s/?#.]+)*(:\d+)?([/?#]\S*)?$/i.test(v), message: 'Enter a valid http(s) URL' },
  slug: { test: v => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v), message: 'Use lowercase letters, numbers and hyphens' },
};

// Empty values ('' for text/date/select, null for numbers) are how a form represents
// "not filled in". Optional single-value fields accept them; list items never do.
const isEmpty = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

// Schema for one non-empty value of a scalar field (a single value, or one list item).
function scalarSchema(f: FieldDef, opts: EntryValidatorOptions): z.ZodMiniType {
  switch (f.type) {
    case 'text':
    case 'multiline': {
      const max = f.options?.maxLength ?? (f.type === 'text' ? SCHEMA_LIMITS.textMaxLength : SCHEMA_LIMITS.multilineMaxLength);
      const min = f.type === 'text' ? f.options?.minLength : undefined;
      const format = f.type === 'text' ? f.options?.format : undefined;
      const pattern = f.type === 'text' ? f.options?.pattern : undefined;
      const patternMessage = (f.type === 'text' && f.options?.patternMessage) || DEFAULT_PATTERN_MESSAGE;
      return z.string().check(z.superRefine((v, ctx) => {
        if (v.trim() === '') return ctx.addIssue({ code: 'custom', message: 'Required' });
        if (v.length > max) ctx.addIssue({ code: 'custom', message: `At most ${max} characters` });
        if (min !== undefined && v.length < min) ctx.addIssue({ code: 'custom', message: `At least ${min} characters` });
        if (format === 'regex') {
          if (pattern !== undefined && matchesTextPattern(pattern, v) === false) ctx.addIssue({ code: 'custom', message: patternMessage });
        } else if (format && !FORMAT_CHECKS[format].test(v)) ctx.addIssue({ code: 'custom', message: FORMAT_CHECKS[format].message });
      }));
    }
    case 'number': {
      const { min, max, integer } = f.options ?? {};
      return z.number({ error: 'Enter a number' }).check(z.superRefine((v, ctx) => {
        if (integer && !Number.isInteger(v)) ctx.addIssue({ code: 'custom', message: 'Enter a whole number' });
        if (min !== undefined && v < min) ctx.addIssue({ code: 'custom', message: `At least ${min}` });
        if (max !== undefined && v > max) ctx.addIssue({ code: 'custom', message: `At most ${max}` });
      }));
    }
    case 'date': {
      const { min, max, includeTime } = f.options ?? {};
      if (includeTime) {
        const minNorm = min ? normalizeDateTime(min) : null;
        const maxNorm = max ? normalizeDateTime(max) : null;
        return z.pipe(
          z.string().check(z.superRefine((v, ctx) => {
            const norm = normalizeDateTime(v);
            if (!norm) return ctx.addIssue({ code: 'custom', message: 'Enter a valid date and time' });
            if (minNorm && norm < minNorm) ctx.addIssue({ code: 'custom', message: `On or after ${min}` });
            if (maxNorm && norm > maxNorm) ctx.addIssue({ code: 'custom', message: `On or before ${max}` });
          })),
          z.transform(v => normalizeDateTime(v) ?? v),
        );
      }
      return z.string().check(z.superRefine((v, ctx) => {
        if (!isValidDate(v)) return ctx.addIssue({ code: 'custom', message: 'Enter a valid date' });
        if (min && v < min) ctx.addIssue({ code: 'custom', message: `On or after ${min}` });
        if (max && v > max) ctx.addIssue({ code: 'custom', message: `On or before ${max}` });
      }));
    }
    case 'select': {
      const values = f.options.choices.map(c => c.value);
      return z.string().check(z.refine(v => values.includes(v), 'Choose one of the options'));
    }
    case 'taxonomy':
      return z.string().check(z.regex(UID_PATTERN, 'Choose a term'));
    case 'reference':
      return z.string().check(z.regex(ENTRY_ID_PATTERN, 'Choose an entry'));
    case 'asset':
      throw new Error('fieldSchema handles files');
    case 'boolean':
      return z.boolean();
    case 'group':
      return objectSchema(f.fields, opts);
    case 'blocks':
      throw new Error('Blocks are lists; fieldSchema handles them');
    case 'rich_text':
      throw new Error('fieldSchema handles rich text');
    case 'table':
      throw new Error('fieldSchema handles tables');
    case 'diagram':
      throw new Error('fieldSchema handles diagrams');
    case 'auto_id':
    case 'parent_id':
    case 'child_ids':
      throw new Error('fieldSchema handles IDs');
    case 'global_field':
      // Callers resolve global fields first (see buildEntryValidator).
      throw new Error(`Unresolved global field "${f.uid}"`);
  }
}

// A scalar value that may be left empty ('' / null), but must be valid when filled in.
// Preserves transformations from `item` (such as date-time UTC normalization).
function emptyOr(item: z.ZodMiniType, required: boolean): z.ZodMiniType {
  return z.pipe(z.unknown(), z.transform((v: unknown, ctx) => {
    if (isEmpty(v)) {
      if (required) ctx.issues.push({ code: 'custom', message: 'Required', input: v });
      return v;
    }
    const r = item.safeParse(v);
    if (!r.success) {
      r.error.issues.forEach(i => ctx.issues.push({ code: 'custom', message: i.message, path: i.path, input: v }));
      return v;
    }
    return r.data;
  }));
}

// Each item is checked against its own block type; the output keeps BLOCK_KEY. A block
// whose type was removed from the schema is kept as it is in drafts (like a removed
// field's value), but has to be removed before review or publishing; a draft can't add one
// (`keptBlockTypes`).
function blocksSchema(f: Extract<FieldDef, { type: 'blocks' }>, opts: EntryValidatorOptions, required: boolean): z.ZodMiniType {
  const byUid = new Map(f.blocks.map(b => [b.uid, objectSchema(b.fields, opts)]));
  const list = z.pipe(
    z.array(z.unknown()).check(
      z.maxLength(SCHEMA_LIMITS.maxListItems, `At most ${SCHEMA_LIMITS.maxListItems} blocks`),
      ...(required ? [z.minLength(1, 'Add at least one block')] : []),
    ),
    z.transform((items: unknown[], ctx) => items.map((item, i) => {
      const type = isPlainObject(item) ? item[BLOCK_KEY] : undefined;
      if (typeof type !== 'string' || !UID_PATTERN.test(type)) {
        ctx.issues.push({ code: 'custom', message: 'Unknown block type', path: [i], input: item });
        return item;
      }
      const schema = byUid.get(type);
      if (!schema) {
        if (!opts.partial) ctx.issues.push({ code: 'custom', message: 'This block type no longer exists; remove the block', path: [i], input: item });
        else if (opts.keptBlockTypes && !opts.keptBlockTypes.has(type)) ctx.issues.push({ code: 'custom', message: 'Unknown block type', path: [i], input: item });
        return item;
      }
      const r = schema.safeParse(item);
      if (!r.success) {
        r.error.issues.forEach(issue => ctx.issues.push({ code: 'custom', message: issue.message, path: [i, ...issue.path], input: item }));
        return item;
      }
      return { [BLOCK_KEY]: type, ...(r.data as object) };
    })),
  );
  // A missing list is the same as an empty one.
  return required ? z.pipe(z.transform((v: unknown) => v ?? []), list) : z.optional(list);
}

// Rich text is rebuilt from the allowlist (sanitizeRichText); an empty document is stored as null.
function richTextSchema(required: boolean): z.ZodMiniType {
  return z.pipe(z.unknown(), z.transform((v: unknown, ctx) => {
    // Sanitize first, so content that isn't allowed is reported rather than read as empty.
    const r = v === undefined || v === null || v === '' ? { doc: null } : sanitizeRichText(v);
    if ('error' in r) {
      ctx.issues.push({ code: 'custom', message: r.error, input: v });
      return null;
    }
    if (isRichTextEmpty(r.doc)) {
      if (required) ctx.issues.push({ code: 'custom', message: 'Required', input: v });
      return null;
    }
    return r.doc;
  }));
}

// A table: { header, rows }, every row as long as the header (shorter rows are padded).
// Numbers and booleans in cells become text. A table with no columns is stored as null.
// Fixed columns must match exactly before review and publishing; a draft may still
// hold a table from before the columns changed (the editor fits it to them).
function tableSchema(f: Extract<FieldDef, { type: 'table' }>, opts: EntryValidatorOptions): z.ZodMiniType {
  const required = !!f.required && !opts.partial;
  const maxRows = f.options?.maxRows ?? TABLE_LIMITS.maxRows;
  const columns = f.options?.columns;
  return z.pipe(z.unknown(), z.transform((v: unknown, ctx) => {
    let failed = false;
    const fail = (message: string, path: (string | number)[] = []) => { failed = true; ctx.issues.push({ code: 'custom', message, path, input: v }); return null; };
    if (v === undefined || v === null || v === '') return required ? fail('Add at least one row') : null;
    if (!isPlainObject(v) || !Array.isArray(v.header) || !Array.isArray(v.rows)) return fail('A table is { header: [...], rows: [[...], ...] }');
    const cell = (c: unknown, max: number, path: (string | number)[]): string | null => {
      const s = c === null || c === undefined ? '' : typeof c === 'string' ? c : typeof c === 'number' || typeof c === 'boolean' ? String(c) : null;
      if (s === null) return fail('Cells hold text', path);
      if (s.length > max) return fail(`At most ${max} characters in a cell`, path);
      return s;
    };
    if (v.header.length > TABLE_LIMITS.maxColumns) return fail(`At most ${TABLE_LIMITS.maxColumns} columns`);
    if (v.rows.length > maxRows) return fail(`At most ${maxRows} rows`);
    const header = v.header.map((h, i) => cell(h, TABLE_LIMITS.maxHeaderLength, ['header', i]));
    const rows = v.rows.map((r, ri) => {
      if (!Array.isArray(r)) return fail('Each row is a list of cells', ['rows', ri]);
      if (r.length > header.length) return fail(`Row ${ri + 1} has more cells than the table has columns`, ['rows', ri]);
      return header.map((_, ci) => cell(r[ci], TABLE_LIMITS.maxCellLength, ['rows', ri, ci]));
    });
    if (failed) return null;
    const table = { header, rows } as TableValue;
    if (header.length === 0) return required ? fail('Add at least one row') : null;
    if (required && isTableEmpty(table)) return fail('Add at least one row');
    if (columns && !opts.partial && !matchesColumns(table, columns)) return fail(`The columns must be: ${columns.join(', ')}`);
    return table;
  }));
}

// A diagram: { xml } with draw.io XML (a bare string of XML is taken too). A render id
// and size that match the shape are kept, so values read back from the API validate;
// the server replaces them with its own render's on every save. Empty is null.
function diagramSchema(required: boolean): z.ZodMiniType {
  return z.pipe(z.unknown(), z.transform((v: unknown, ctx) => {
    const fail = (message: string) => { ctx.issues.push({ code: 'custom', message, input: v }); return null; };
    if (v === undefined || v === null || v === '') return required ? fail('Draw or import a diagram') : null;
    const r = cleanDiagramValue(typeof v === 'string' ? { xml: v } : v);
    return 'error' in r ? fail(r.error) : r.value;
  }));
}

// A file: its asset id, or { assetId, caption } (captions.ts), saved as the id alone when
// the caption is empty. Empty is '' (a draft's list may hold items not chosen yet).
function assetSchema(f: Extract<FieldDef, { type: 'asset' }>, opts: EntryValidatorOptions): z.ZodMiniType {
  const required = !!f.required && !opts.partial;
  const one = (v: unknown, ctx: { issues: z.core.$ZodRawIssue[] }, path: number[] = []) => {
    const r = cleanAssetValue(v);
    if ('error' in r) ctx.issues.push({ code: 'custom', message: r.error, path, input: v });
    return 'error' in r ? v : r.value;
  };
  if (f.multiple) {
    const list = z.pipe(
      z.array(z.unknown()).check(
        z.maxLength(SCHEMA_LIMITS.maxListItems, `At most ${SCHEMA_LIMITS.maxListItems} items`),
        ...(required ? [z.minLength(1, 'Required')] : []),
      ),
      z.transform((items: unknown[], ctx) => items.map((v, i) => (opts.partial && isEmpty(v) ? v : one(v, ctx, [i])))),
    );
    // A missing list is the same as an empty one.
    return required ? z.pipe(z.transform((v: unknown) => v ?? []), list) : z.optional(list);
  }
  return z.pipe(z.unknown(), z.transform((v: unknown, ctx) => {
    if (!isEmpty(v)) return one(v, ctx);
    if (required) ctx.issues.push({ code: 'custom', message: 'Required', input: v });
    return v;
  }));
}

// An Auto ID or a Parent ID: one ID, or nothing yet (null). Whether it's the list's is
// checked on the list (idListChecks).
const idSchema = z.unknown().check(z.superRefine((v, ctx) => {
  if (v === undefined || v === null || v === '') return;
  if (typeof v !== 'string' || v.length > AUTO_ID_LIMITS.maxIdLength) ctx.addIssue({ code: 'custom', message: 'An ID is one line of text' });
}));

// Child IDs: a list of IDs (the server works them out again on every save).
const childIdsSchema = z.unknown().check(z.superRefine((v, ctx) => {
  if (v === undefined || v === null) return;
  if (!Array.isArray(v) || v.length > SCHEMA_LIMITS.maxListItems || v.some(id => typeof id !== 'string' || id.length > AUTO_ID_LIMITS.maxIdLength)) {
    ctx.addIssue({ code: 'custom', message: 'A list of IDs' });
  }
}));

// A list with an Auto ID: its items' IDs are the list's and unique, and Parent IDs are other items'.
function idListChecks(f: FieldDef): z.core.$ZodCheck<unknown[]>[] {
  const list = idListOf(f);
  if (!list) return [];
  return [z.superRefine((items: unknown[], ctx) => {
    for (const [key, message] of Object.entries({ ...idProblems(list, items), ...parentProblems(list, items) })) {
      const [i, field] = key.split('.');
      ctx.addIssue({ code: 'custom', message, path: [Number(i), field!] });
    }
  })];
}

function fieldSchema(f: FieldDef, opts: EntryValidatorOptions): z.ZodMiniType {
  if (f.type === 'auto_id' || f.type === 'parent_id') return idSchema;
  if (f.type === 'child_ids') return childIdsSchema;
  if (f.type === 'asset') return assetSchema(f, opts);
  if (f.type === 'blocks') return blocksSchema(f, opts, !!f.required && !opts.partial);
  if (f.type === 'rich_text') return richTextSchema(!!f.required && !opts.partial);
  if (f.type === 'table') return tableSchema(f, opts);
  if (f.type === 'diagram') return diagramSchema(!!f.required && !opts.partial);
  const item = scalarSchema(f, opts);
  const required = f.required && !opts.partial;
  const isScalar = f.type !== 'group' && f.type !== 'boolean';

  if (f.multiple) {
    // A draft may hold list items that haven't been filled in yet.
    const listItem = opts.partial && isScalar ? emptyOr(item, false) : item;
    const minItems = f.type === 'taxonomy' && !opts.partial ? f.options?.minItems : undefined;
    const maxItems = f.type === 'taxonomy' && f.options?.maxItems !== undefined ? f.options.maxItems : SCHEMA_LIMITS.maxListItems;
    const list = z.array(listItem).check(
      z.maxLength(maxItems, `At most ${maxItems} items`),
      ...(required ? [z.minLength(1, f.type === 'group' ? 'Add at least one item' : 'Required')] : []),
      ...(minItems !== undefined ? [z.minLength(minItems, `Choose at least ${minItems} item${minItems === 1 ? '' : 's'}`)] : []),
      ...(f.type === 'select' ? [z.refine<unknown[]>(vs => new Set(vs).size === vs.length, 'Each choice can be selected once')] : []),
      ...(f.type === 'taxonomy' ? [z.refine<unknown[]>(vs => new Set(vs).size === vs.length, 'Each term can be selected once')] : []),
      ...idListChecks(f),
    );
    // A missing list is the same as an empty one.
    return required || minItems !== undefined ? z.pipe(z.transform((v: unknown) => v ?? []), list) : z.optional(list);
  }

  if (!isScalar) return required ? item : z.optional(item);
  return emptyOr(item, !!required);
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function objectSchema(fields: FieldDef[], opts: EntryValidatorOptions): z.ZodMiniType {
  const keys = fields.map(f => f.uid);
  const hasConditional = !opts.partial && fields.some(f => f.showWhen && f.required);
  if (!hasConditional) {
    // Unknown keys are dropped from the parsed output (data for removed fields is
    // kept or discarded by the caller, not by validation).
    const shape = z.object(Object.fromEntries(fields.map(f => [f.uid, fieldSchema(f, opts)])));
    // Zod rejects a missing key outright ("Invalid input"). Check it as an empty value
    // instead, so a field added after an entry was saved reads "Required" (or passes
    // when optional), and keep it out of the output.
    return z.pipe(
      z.transform((v: unknown) => (isPlainObject(v) ? { ...Object.fromEntries(keys.map(k => [k, undefined])), ...v } : v)),
      z.pipe(shape, z.transform(o => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined)))),
    );
  }
  const requiredSchemas = new Map(fields.map(f => [f.uid, fieldSchema(f, opts)]));
  const optionalSchemas = new Map(fields.map(f => [f.uid, f.showWhen && f.required ? fieldSchema({ ...f, required: false }, opts) : requiredSchemas.get(f.uid)!]));
  return z.pipe(z.unknown(), z.transform((v: unknown, ctx) => {
    if (!isPlainObject(v)) {
      ctx.issues.push({ code: 'custom', message: 'Expected an object', input: v });
      return v;
    }
    const out: Record<string, unknown> = {};
    for (const f of fields) {
      const visible = isFieldVisible(f, v);
      const schema = visible ? requiredSchemas.get(f.uid)! : optionalSchemas.get(f.uid)!;
      const r = schema.safeParse(v[f.uid]);
      if (!r.success) {
        r.error.issues.forEach(issue => ctx.issues.push({ code: 'custom', message: issue.message, path: [f.uid, ...issue.path], input: v[f.uid] }));
      } else if (r.data !== undefined) {
        out[f.uid] = r.data;
      }
    }
    return out;
  }));
}

export function buildEntryValidator(
  schema: FieldDef[],
  globalFields: GlobalFieldMap = {},
  opts: EntryValidatorOptions = {},
): z.ZodMiniType<EntryValues> {
  return objectSchema(resolveSchema(schema, globalFields), opts) as z.ZodMiniType<EntryValues>;
}

// Errors keyed by dotted path ('contacts.0.email'), the shape forms need.
export function entryErrors(error: z.core.$ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.');
    out[key] ??= issue.message;
  }
  return out;
}

// Every taxonomy term in `values` (resolved schema): its dotted path, taxonomy uid and term uid.
export function collectTaxonomyTerms(schema: FieldDef[], values: EntryValues, prefix = ''): { path: string; taxonomy: string; term: string }[] {
  const out: { path: string; taxonomy: string; term: string }[] = [];
  for (const f of schema) {
    const path = prefix ? `${prefix}.${f.uid}` : f.uid;
    const v = values?.[f.uid];
    const items = f.multiple ? (Array.isArray(v) ? v : []) : [v];
    items.forEach((item, i) => {
      const at = f.multiple ? `${path}.${i}` : path;
      if (f.type === 'taxonomy' && typeof item === 'string' && UID_PATTERN.test(item)) out.push({ path: at, taxonomy: f.taxonomy, term: item });
      if (f.type === 'group' && item && typeof item === 'object') out.push(...collectTaxonomyTerms(f.fields, item as EntryValues, at));
      if (f.type === 'blocks') {
        (Array.isArray(item) ? item : []).forEach((block, bi) => {
          const def = isPlainObject(block) ? f.blocks.find(b => b.uid === block[BLOCK_KEY]) : undefined;
          if (def) out.push(...collectTaxonomyTerms(def.fields, block as EntryValues, `${at}.${bi}`));
        });
      }
    });
  }
  return out;
}

// Every reference in `values` (resolved schema): its dotted path, entry id and the
// content types it may link to. Values that aren't ids are skipped (validation reports them).
export function collectReferences(schema: FieldDef[], values: EntryValues, prefix = ''): { path: string; id: string; refTo: string[] }[] {
  const out: { path: string; id: string; refTo: string[] }[] = [];
  for (const f of schema) {
    const path = prefix ? `${prefix}.${f.uid}` : f.uid;
    const v = values?.[f.uid];
    const items = f.multiple ? (Array.isArray(v) ? v : []) : [v];
    items.forEach((item, i) => {
      const at = f.multiple ? `${path}.${i}` : path;
      if (f.type === 'reference' && typeof item === 'string' && ENTRY_ID_PATTERN.test(item)) out.push({ path: at, id: item, refTo: f.refTo });
      if (f.type === 'rich_text') richTextEmbeddedEntries(item).forEach(e => out.push({ path: at, id: e.entryId, refTo: [] }));
      if (f.type === 'group' && item && typeof item === 'object') out.push(...collectReferences(f.fields, item as EntryValues, at));
      if (f.type === 'blocks') {
        (Array.isArray(item) ? item : []).forEach((block, bi) => {
          const def = isPlainObject(block) ? f.blocks.find(b => b.uid === block[BLOCK_KEY]) : undefined;
          if (def) out.push(...collectReferences(def.fields, block as EntryValues, `${at}.${bi}`));
        });
      }
    });
  }
  return out;
}

// Every asset in `values` (resolved schema): its dotted path, asset id, and required kind.
// Values that aren't ids are skipped (validation reports them).
export function collectAssets(schema: FieldDef[], values: EntryValues, prefix = ''): { path: string; id: string; imagesOnly: boolean; kind?: 'image' | 'video' | 'audio' | 'document' }[] {
  const out: { path: string; id: string; imagesOnly: boolean; kind?: 'image' | 'video' | 'audio' | 'document' }[] = [];
  for (const f of schema) {
    const path = prefix ? `${prefix}.${f.uid}` : f.uid;
    const v = values?.[f.uid];
    const items = f.multiple ? (Array.isArray(v) ? v : []) : [v];
    items.forEach((item, i) => {
      const at = f.multiple ? `${path}.${i}` : path;
      const assetId = f.type === 'asset' ? assetIdOf(item) : null;
      if (assetId) out.push({ path: at, id: assetId, imagesOnly: f.type === 'asset' && f.options?.kind === 'image', kind: f.type === 'asset' ? f.options?.kind : undefined });
      // Images in rich text are image assets too.
      if (f.type === 'rich_text') richTextImages(item).forEach(id => out.push({ path: at, id, imagesOnly: true, kind: 'image' }));
      if (f.type === 'group' && isPlainObject(item)) out.push(...collectAssets(f.fields, item, at));
      if (f.type === 'blocks') {
        (Array.isArray(item) ? item : []).forEach((block, bi) => {
          const def = isPlainObject(block) ? f.blocks.find(b => b.uid === block[BLOCK_KEY]) : undefined;
          if (def) out.push(...collectAssets(def.fields, block as EntryValues, `${at}.${bi}`));
        });
      }
    });
  }
  return out;
}

// Every diagram in `values` (resolved schema): its dotted path and the value object
// itself (the server fills in each render's id and size in place).
export function collectDiagrams(schema: FieldDef[], values: EntryValues, prefix = ''): { path: string; value: DiagramValue }[] {
  const out: { path: string; value: DiagramValue }[] = [];
  for (const f of schema) {
    const path = prefix ? `${prefix}.${f.uid}` : f.uid;
    const v = values?.[f.uid];
    const items = f.multiple ? (Array.isArray(v) ? v : []) : [v];
    items.forEach((item, i) => {
      const at = f.multiple ? `${path}.${i}` : path;
      if (f.type === 'diagram' && isDiagramValue(item)) out.push({ path: at, value: item });
      // Diagrams in rich text: each node's attributes are its value.
      if (f.type === 'rich_text') richTextDiagrams(item).forEach(value => out.push({ path: at, value }));
      if (f.type === 'group' && isPlainObject(item)) out.push(...collectDiagrams(f.fields, item, at));
      if (f.type === 'blocks') {
        (Array.isArray(item) ? item : []).forEach((block, bi) => {
          const def = isPlainObject(block) ? f.blocks.find(b => b.uid === block[BLOCK_KEY]) : undefined;
          if (def) out.push(...collectDiagrams(def.fields, block as EntryValues, `${at}.${bi}`));
        });
      }
    });
  }
  return out;
}

// Starting values for a new entry: what an untouched form holds, including field defaults.
export function initialValues(schema: FieldDef[], globalFields: GlobalFieldMap = {}): EntryValues {
  const valueFor = (f: FieldDef): unknown => {
    if (f.multiple || f.type === 'blocks') return [];
    switch (f.type) {
      case 'number': return f.defaultValue !== undefined ? f.defaultValue : null;
      case 'rich_text': case 'table': case 'diagram': case 'auto_id': case 'parent_id': return null;
      case 'child_ids': return [];
      case 'boolean': return f.defaultValue !== undefined ? f.defaultValue : false;
      case 'text': case 'multiline': case 'select': return f.defaultValue !== undefined ? f.defaultValue : '';
      case 'date': {
        if (f.defaultValue === undefined) return '';
        return f.options?.includeTime ? (normalizeDateTime(f.defaultValue) ?? f.defaultValue) : f.defaultValue;
      }
      case 'group': return Object.fromEntries(f.fields.map(c => [c.uid, valueFor(c)]));
      default: return '';
    }
  };
  return Object.fromEntries(resolveSchema(schema, globalFields).map(f => [f.uid, valueFor(f)]));
}

// Applies field `defaultValue`s to omitted (undefined) keys on new entry creation,
// preserving any explicit value the caller provided (including '', null, or false).
export function applyDefaults(schema: FieldDef[], values: unknown): EntryValues {
  const src = isPlainObject(values) ? values : {};
  const out: EntryValues = { ...src };
  for (const f of schema) {
    if (f.multiple) {
      if (f.type === 'group' && Array.isArray(out[f.uid])) {
        out[f.uid] = (out[f.uid] as unknown[]).map(item => (isPlainObject(item) ? applyDefaults(f.fields, item) : item));
      }
      continue;
    }
    if (f.type === 'blocks') {
      if (Array.isArray(out[f.uid])) {
        out[f.uid] = (out[f.uid] as unknown[]).map(item => {
          if (!isPlainObject(item)) return item;
          const def = f.blocks.find(b => b.uid === item[BLOCK_KEY]);
          return def ? { [BLOCK_KEY]: def.uid, ...applyDefaults(def.fields, item) } : item;
        });
      }
      continue;
    }
    if (f.type === 'group') {
      if (isPlainObject(out[f.uid])) {
        out[f.uid] = applyDefaults(f.fields, out[f.uid]);
      } else if (!(f.uid in src) || src[f.uid] === undefined) {
        const defaults = applyDefaults(f.fields, {});
        if (Object.keys(defaults).length > 0) out[f.uid] = defaults;
      }
      continue;
    }
    if ((!(f.uid in src) || src[f.uid] === undefined) && 'defaultValue' in f && f.defaultValue !== undefined) {
      out[f.uid] = f.type === 'date' && f.options?.includeTime
        ? (normalizeDateTime(f.defaultValue) ?? f.defaultValue)
        : f.defaultValue;
    }
  }
  return out;
}

// Auto-populates empty slug fields from their configured `options.slugSource` sibling text field.
export function applyAutoSlugs(schema: FieldDef[], values: unknown): EntryValues {
  const src = isPlainObject(values) ? values : {};
  const out: EntryValues = { ...src };
  for (const f of schema) {
    if (f.type === 'text' && !f.multiple && f.options?.format === 'slug' && f.options.slugSource) {
      const current = out[f.uid];
      if (isEmpty(current)) {
        const sourceVal = out[f.options.slugSource];
        if (typeof sourceVal === 'string' && sourceVal.trim() !== '') {
          const generated = slugify(sourceVal, f.options.maxLength ?? SCHEMA_LIMITS.textMaxLength);
          if (generated) out[f.uid] = generated;
        }
      }
    } else if (f.type === 'group') {
      if (f.multiple && Array.isArray(out[f.uid])) {
        out[f.uid] = (out[f.uid] as unknown[]).map(item => (isPlainObject(item) ? applyAutoSlugs(f.fields, item) : item));
      } else if (!f.multiple && isPlainObject(out[f.uid])) {
        out[f.uid] = applyAutoSlugs(f.fields, out[f.uid]);
      }
    } else if (f.type === 'blocks' && Array.isArray(out[f.uid])) {
      out[f.uid] = (out[f.uid] as unknown[]).map(item => {
        if (!isPlainObject(item)) return item;
        const def = f.blocks.find(b => b.uid === item[BLOCK_KEY]);
        return def ? { [BLOCK_KEY]: def.uid, ...applyAutoSlugs(def.fields, item) } : item;
      });
    }
  }
  return out;
}

// A new item of one block type, for a blocks field's "Add" buttons.
export function initialBlock(f: Extract<FieldDef, { type: 'blocks' }>, blockUid: string): EntryValues {
  const def = f.blocks.find(b => b.uid === blockUid);
  return { [BLOCK_KEY]: blockUid, ...initialValues(def?.fields ?? []) };
}

// A new item for a `multiple` field (used by list "Add" buttons).
export function initialItem(f: FieldDef, globalFields: GlobalFieldMap = {}): unknown {
  const [resolved] = resolveSchema([{ ...f, multiple: false }], globalFields);
  return initialValues([resolved!])[resolved!.uid];
}