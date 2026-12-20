// Field definitions: the schema of a content type or global field (docs/design.md §4).
// The server validates every saved schema with validateSchema(); the builder runs
// the same checks live, so the two never disagree.
import { z } from 'zod/mini';
import { ASSET_KINDS, type AssetKind } from './assets';
import { RECOUNT_MODES, digitsProblem, prefixProblem, type AutoIdOptions } from './autoIds';
import { SHOW_WHEN_OPERATORS, showWhenProblem, type ShowWhenCondition } from './showWhen';
import { TABLE_LIMITS } from './tables';
import { TEXT_PATTERN_LIMITS, matchesTextPattern, textPatternProblem } from './textPattern';

export const FIELD_TYPES = ['text', 'multiline', 'rich_text', 'number', 'boolean', 'date', 'select', 'taxonomy', 'reference', 'asset', 'table', 'diagram', 'auto_id', 'parent_id', 'child_ids', 'group', 'blocks', 'global_field'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

// 'regex' takes the field's own `pattern`, which runs through RE2 (textPattern.ts),
// never RegExp: a pathological pattern would otherwise block the server (ReDoS).
export const TEXT_FORMATS = ['email', 'url', 'slug', 'regex'] as const;
export type TextFormat = (typeof TEXT_FORMATS)[number];

export const FIELD_TYPE_INFO: Record<FieldType, { label: string; description: string }> = {
  text: { label: 'Single line text', description: 'Short text such as a name or title' },
  multiline: { label: 'Multi-line text', description: 'Paragraphs of plain text' },
  rich_text: { label: 'Rich text', description: 'Formatted text: headings, lists, links, bold and italic' },
  number: { label: 'Number', description: 'Integer or decimal, with optional limits' },
  boolean: { label: 'Checkbox', description: 'Yes / no' },
  date: { label: 'Date', description: 'A calendar date' },
  select: { label: 'Select', description: 'One (or several) of a fixed list of choices' },
  taxonomy: { label: 'Taxonomy', description: 'One or more terms from a project taxonomy (categories, tags, topics…)' },
  reference: { label: 'Reference', description: 'A link to another entry, e.g. an author or related pages' },
  asset: { label: 'File / image', description: 'A file from the project’s assets, e.g. a photo or a PDF' },
  table: { label: 'Table', description: 'Rows and columns of text, typed in or imported from a spreadsheet' },
  diagram: { label: 'Diagram (draw.io)', description: 'A flowchart or other diagram, drawn in the draw.io editor or imported from a .drawio file' },
  auto_id: { label: 'Auto ID', description: 'Numbers each item of a list automatically, e.g. CAD-7' },
  parent_id: { label: 'Parent ID', description: 'The ID of another item of the same list that this item belongs under' },
  child_ids: { label: 'Child IDs', description: 'The IDs of the items whose parent this item is, filled in automatically' },
  group: { label: 'Group', description: 'Nested fields, e.g. a contact with name and email' },
  blocks: { label: 'Modular blocks', description: 'A list of sections, each one of several block types (hero, quote, image and text …)' },
  global_field: { label: 'Global field', description: "A reusable group defined in the project's global fields" },
};

interface BaseField {
  uid: string;
  displayName: string;
  helpText?: string;
  required?: boolean;
  multiple?: boolean;   // a list of values (or of groups)
  localized?: boolean;  // translated per locale (top-level fields only; see locales.ts)
  showWhen?: ShowWhenCondition;   // conditional visibility based on a sibling scalar field
}

// `unique` (text and number fields at a content type's top level, holding one value): no two
// entries of the content type may share a value (uniqueFields.ts).
export interface TextField extends BaseField {
  type: 'text';
  unique?: boolean;
  defaultValue?: string;
  // pattern and patternMessage: only with format 'regex'. slugSource: only with format 'slug'
  // (uid of a sibling single-value text field). markdown: the value is Markdown
  // (inline formatting only), printed formatted (markdownText.ts); not with a format.
  options?: { minLength?: number; maxLength?: number; format?: TextFormat; pattern?: string; patternMessage?: string; slugSource?: string; markdown?: boolean };
}
export interface MultilineField extends BaseField {
  type: 'multiline';
  defaultValue?: string;
  // markdown: the value is Markdown, printed formatted (markdownText.ts).
  options?: { maxLength?: number; markdown?: boolean };
}
// The value is a ProseMirror document (see richText.ts), or null when empty.
export interface RichTextField extends BaseField {
  type: 'rich_text';
}
export interface NumberField extends BaseField {
  type: 'number';
  unique?: boolean;
  defaultValue?: number;
  options?: { min?: number; max?: number; integer?: boolean };
}
export interface BooleanField extends BaseField {
  type: 'boolean';
  defaultValue?: boolean;
}
export interface DateField extends BaseField {
  type: 'date';
  defaultValue?: string;
  // includeTime: when true, values (and min/max/defaultValue) are ISO-8601 date-times
  // normalized to canonical UTC (YYYY-MM-DDTHH:mm:ssZ); otherwise YYYY-MM-DD.
  options?: { min?: string; max?: string; includeTime?: boolean };
}
export interface SelectChoice {
  value: string;
  label: string;
}
export interface SelectField extends BaseField {
  type: 'select';
  defaultValue?: string;
  options: { choices: SelectChoice[] };
}
// One or more term uids from a project taxonomy (taxonomies.ts).
export interface TaxonomyField extends BaseField {
  type: 'taxonomy';
  taxonomy: string;             // uid of a project taxonomy
  options?: { minItems?: number; maxItems?: number };
}
// The value is the linked entry's id (a list of ids when `multiple`).
export interface ReferenceField extends BaseField {
  type: 'reference';
  refTo: string[];              // content type uids it may link to
}
// The value is the asset's id (a list of ids when `multiple`).
export interface AssetField extends BaseField {
  type: 'asset';
  options?: { kind?: AssetKind };   // restrict to one asset kind (e.g. 'image', 'video', 'audio', 'document')
}
// The value is a TableValue ({ header, rows }, see tables.ts), or null when empty.
// With `columns`, every table has exactly those columns and editors only add rows.
export interface TableField extends BaseField {
  type: 'table';
  options?: { columns?: string[]; maxRows?: number };
}
// The value is a DiagramValue ({ xml, … }, see diagrams.ts), or null when empty.
export interface DiagramField extends BaseField {
  type: 'diagram';
}
// Auto IDs (autoIds.ts): only directly in a list of groups, one of each per list, holding one
// value and never required, unique or translatable (validateSchema refuses those flags,
// which the types only allow so it can say so). An Auto ID's value is "CAD-7" (null until
// numbered), a Parent ID's another item's ID or null, Child IDs a list of IDs.
export interface AutoIdField extends BaseField {
  type: 'auto_id';
  unique?: boolean;
  options?: AutoIdOptions;
}
export interface ParentIdField extends BaseField {
  type: 'parent_id';
  unique?: boolean;
}
export interface ChildIdsField extends BaseField {
  type: 'child_ids';
  unique?: boolean;
}
export const ID_FIELD_TYPES: readonly FieldType[] = ['auto_id', 'parent_id', 'child_ids'];

// printAs 'table': how generated documents show it (templates.ts, defaultTemplate). A list
// of groups prints a row per item and a column per field; a single group, its fields'
// names and values side by side. The entry form is the same either way.
export type PrintAs = 'table';

export interface GroupField extends BaseField {
  type: 'group';
  fields: FieldDef[];
  printAs?: PrintAs;
}
// Where a block type comes from when it's one of the project's reusable blocks
// (reusableBlocks.ts): the block and the version of it the content type was given.
export interface BlockSource { uid: string; version: number }

// One block type of a modular blocks field: shaped like a group, so the builder's
// field tree treats it as one, but never required or multiple itself. `titleField`
// names a single-line text field of the block that labels each block (a page's title).
// `source`: a reusable block's; its fields and titleField are then that version's,
// which the server puts in on every save (withReusableBlocks). `fromGroup`: one of the
// options of the block group its blocks field uses (blockGroups.ts), not the field's own.
// `startsSection`: each block of this type starts a new section of the list, which the
// entry editor shows one at a time (blockSections.ts); nothing else reads it.
export type BlockDef = Omit<GroupField, 'required' | 'multiple' | 'printAs'> & { titleField?: string; startsSection?: boolean; source?: BlockSource; fromGroup?: boolean };

// Where a blocks field's options come from when it uses one of the project's block groups
// (blockGroups.ts): the group and the version of it the content type was given.
export interface BlockGroupRef { uid: string; version: number }

// Always a list. Each item is `{ _block: <block uid>, ...that block's fields }`
// (field uids start with a letter, so `_block` can't clash with one).
// `library`: the block types are the team's section library (sections.ts), and the
// server keeps `blocks` in step with it; the entry editor shows each item as a page.
// `group`: the block types start with that version of a block group's (marked
// `fromGroup`), which the server puts in on every save (withBlockGroups); the rest are
// the field's own.
export interface BlocksField extends BaseField {
  type: 'blocks';
  blocks: BlockDef[];
  library?: boolean;
  group?: BlockGroupRef;
}

export const BLOCK_KEY = '_block';

export interface GlobalFieldRef extends BaseField {
  type: 'global_field';
  globalFieldUid: string;
  printAs?: PrintAs;            // as for a group (it resolves to one)
}

export type FieldDef =
  | TextField | MultilineField | RichTextField | NumberField | BooleanField | DateField | SelectField | TaxonomyField | ReferenceField | AssetField | TableField | DiagramField
  | AutoIdField | ParentIdField | ChildIdsField | GroupField | BlocksField | GlobalFieldRef;

// Global fields available to a schema, by uid (only their schema matters here).
export type GlobalFieldMap = Record<string, { title: string; schema: FieldDef[] }>;

// Field and content type uids: become object keys in entries and paths in delivery
// queries, so no '$' or '.' (Mongo operators / path separators) and no leading '_'.
export const UID_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

// Names the CMS uses itself (or that would shadow object built-ins).
export const RESERVED_UIDS: readonly string[] = [
  'id', 'uid', 'version', 'locale', 'status', 'workflow_stage', 'content_type', 'project_id',
  'created_at', 'created_by', 'updated_at', 'updated_by', 'published_at', 'publish_details',
  'constructor', 'prototype', 'hasownproperty', 'tostring', 'valueof',
];

export const SCHEMA_LIMITS = {
  maxFields: 250,       // across all nesting levels
  maxDepth: 4,          // groups inside groups
  textMaxLength: 1000,
  multilineMaxLength: 50_000,
  maxChoices: 200,
  maxListItems: 500,    // values in a `multiple` field (and blocks in a blocks field)
  maxBlockTypes: 20,
} as const;

export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const DATETIME_PATTERN = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})?$/;

export function isValidDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
}

// Parses an ISO-8601 date-time string (with optional seconds, ms, and Z/offset; naive treated
// as UTC) and returns canonical UTC `YYYY-MM-DDTHH:mm:ssZ`, or null if invalid.
export function normalizeDateTime(value: string): string | null {
  const m = DATETIME_PATTERN.exec(value);
  if (!m) return null;
  const [, datePart, hh, mm, ss = '00', , tz = 'Z'] = m;
  if (!isValidDate(datePart!)) return null;
  const h = Number(hh);
  const mi = Number(mm);
  const s = Number(ss);
  if (h > 23 || mi > 59 || s > 59) return null;
  if (tz !== 'Z') {
    const offH = Number(tz.slice(1, 3));
    const offM = Number(tz.slice(4, 6));
    if (offH > 23 || offM > 59) return null;
  }
  const iso = `${datePart}T${hh}:${mm}:${ss}${tz}`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function isValidDateTime(value: string): boolean {
  return normalizeDateTime(value) !== null;
}

// 'Project Title' → 'project_title'. Used for new fields and content types in the builder.
export function toUid(name: string): string {
  const base = name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join('_')
    .slice(0, 64);
  if (!base) return 'field';
  return /^[a-z]/.test(base) ? base : `f_${base}`.slice(0, 64);
}

// ── Structural schema (Zod) ──────────────────────────────────────────────────
// zod/mini (functional checks instead of methods) because this ships to the browser.

const uidSchema = z.string().check(z.regex(UID_PATTERN, 'Use lowercase letters, numbers and underscores, starting with a letter'));
const count = (...checks: z.core.$ZodCheck<number>[]) => z.int().check(z.nonnegative(), ...checks);
const showWhenSchema = z.strictObject({
  field: uidSchema,
  operator: z.enum(SHOW_WHEN_OPERATORS),
  value: z.optional(z.union([z.string().check(z.maxLength(500)), z.number(), z.boolean()])),
});

const base = {
  uid: uidSchema,
  displayName: z.string().check(z.trim(), z.minLength(1, 'Display name is required'), z.maxLength(120)),
  helpText: z.optional(z.string().check(z.maxLength(500))),
  required: z.optional(z.boolean()),
  multiple: z.optional(z.boolean()),
  localized: z.optional(z.boolean()),
  showWhen: z.optional(showWhenSchema),
};

export const fieldDefSchema: z.ZodMiniType<FieldDef> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.strictObject({
      ...base,
      type: z.literal('text'),
      unique: z.optional(z.boolean()),
      defaultValue: z.optional(z.string()),
      options: z.optional(z.strictObject({
        minLength: z.optional(count(z.maximum(SCHEMA_LIMITS.textMaxLength))),
        maxLength: z.optional(count(z.minimum(1), z.maximum(SCHEMA_LIMITS.textMaxLength))),
        format: z.optional(z.enum(TEXT_FORMATS)),
        pattern: z.optional(z.string().check(z.maxLength(TEXT_PATTERN_LIMITS.maxLength))),
        patternMessage: z.optional(z.string().check(z.trim(), z.maxLength(TEXT_PATTERN_LIMITS.maxMessageLength))),
        slugSource: z.optional(uidSchema),
        markdown: z.optional(z.boolean()),
      })),
    }),
    z.strictObject({
      ...base,
      type: z.literal('multiline'),
      defaultValue: z.optional(z.string()),
      options: z.optional(z.strictObject({
        maxLength: z.optional(count(z.minimum(1), z.maximum(SCHEMA_LIMITS.multilineMaxLength))),
        markdown: z.optional(z.boolean()),
      })),
    }),
    z.strictObject({ ...base, type: z.literal('rich_text') }),
    z.strictObject({
      ...base,
      type: z.literal('number'),
      unique: z.optional(z.boolean()),
      defaultValue: z.optional(z.number()),
      options: z.optional(z.strictObject({
        min: z.optional(z.number()),   // Zod 4 numbers are finite
        max: z.optional(z.number()),
        integer: z.optional(z.boolean()),
      })),
    }),
    z.strictObject({ ...base, type: z.literal('boolean'), defaultValue: z.optional(z.boolean()) }),
    z.strictObject({
      ...base,
      type: z.literal('date'),
      defaultValue: z.optional(z.string()),
      options: z.optional(z.strictObject({
        min: z.optional(z.string()),
        max: z.optional(z.string()),
        includeTime: z.optional(z.boolean()),
      })),
    }),
    z.strictObject({
      ...base,
      type: z.literal('select'),
      defaultValue: z.optional(z.string()),
      options: z.strictObject({
        choices: z.array(z.strictObject({
          value: z.string().check(z.trim(), z.minLength(1, 'Choice value is required'), z.maxLength(100)),
          label: z.string().check(z.trim(), z.minLength(1, 'Choice label is required'), z.maxLength(200)),
        })).check(z.minLength(1, 'Add at least one choice'), z.maxLength(SCHEMA_LIMITS.maxChoices)),
      }),
    }),
    z.strictObject({
      ...base,
      type: z.literal('taxonomy'),
      taxonomy: uidSchema,
      options: z.optional(z.strictObject({
        minItems: z.optional(count(z.minimum(1), z.maximum(SCHEMA_LIMITS.maxListItems))),
        maxItems: z.optional(count(z.minimum(1), z.maximum(SCHEMA_LIMITS.maxListItems))),
      })),
    }),
    z.strictObject({
      ...base, type: z.literal('reference'),
      refTo: z.array(uidSchema).check(z.minLength(1, 'Choose at least one content type to link to'), z.maxLength(10)),
    }),
    z.strictObject({ ...base, type: z.literal('asset'), options: z.optional(z.strictObject({ kind: z.optional(z.enum(ASSET_KINDS)) })) }),
    z.strictObject({
      ...base, type: z.literal('table'),
      options: z.optional(z.strictObject({
        columns: z.optional(z.array(z.string().check(z.trim(), z.minLength(1, 'Name every column'), z.maxLength(TABLE_LIMITS.maxHeaderLength)))
          .check(z.minLength(1, 'Add at least one column'), z.maxLength(TABLE_LIMITS.maxColumns))),
        maxRows: z.optional(count(z.minimum(1), z.maximum(TABLE_LIMITS.maxRows))),
      })),
    }),
    z.strictObject({ ...base, type: z.literal('diagram') }),
    // Prefix and digits are checked in validateSchema, with readable messages.
    z.strictObject({
      ...base, type: z.literal('auto_id'), unique: z.optional(z.boolean()),
      options: z.optional(z.strictObject({
        prefix: z.optional(z.string()),
        digits: z.optional(z.number()),
        start: z.optional(count(z.maximum(1_000_000_000))),
        recount: z.optional(z.enum(RECOUNT_MODES)),
      })),
    }),
    z.strictObject({ ...base, type: z.literal('parent_id'), unique: z.optional(z.boolean()) }),
    z.strictObject({ ...base, type: z.literal('child_ids'), unique: z.optional(z.boolean()) }),
    z.strictObject({ ...base, type: z.literal('group'), fields: z.array(fieldDefSchema), printAs: z.optional(z.literal('table')) }),
    z.strictObject({
      ...base, type: z.literal('blocks'),
      blocks: z.array(z.strictObject({
        uid: uidSchema, displayName: base.displayName, helpText: base.helpText, type: z.literal('group'), fields: z.array(fieldDefSchema),
        titleField: z.optional(uidSchema),
        startsSection: z.optional(z.boolean()),
        source: z.optional(z.strictObject({ uid: uidSchema, version: z.int().check(z.positive()) })),
        fromGroup: z.optional(z.boolean()),
      })).check(z.maxLength(SCHEMA_LIMITS.maxBlockTypes)),
      library: z.optional(z.boolean()),
      group: z.optional(z.strictObject({ uid: uidSchema, version: z.int().check(z.positive()) })),
    }),
    z.strictObject({ ...base, type: z.literal('global_field'), globalFieldUid: uidSchema, printAs: z.optional(z.literal('table')) }),
  ]),
);

// ── Semantic validation ──────────────────────────────────────────────────────

// path: from the schema root, e.g. [2, 'fields', 0, 'uid'] is the uid of the first
// field inside the third top-level field. The builder uses it to highlight fields.
export interface SchemaIssue {
  path: (string | number)[];
  message: string;
}

export interface ValidateSchemaOptions {
  globalFields?: GlobalFieldMap;
  // Global fields can't contain other global fields (keeps resolution one level deep, no cycles).
  isGlobalField?: boolean;
  // The project's content type uids, to check what references may link to.
  contentTypes?: string[];
  // The project's taxonomy uids, to check what taxonomy fields may reference.
  taxonomies?: string[];
  // A section of a team's library (sections.ts): the fields of one block type, used by
  // every project of the team, so nothing that belongs to one project (global fields,
  // references) and no blocks.
  isSection?: boolean;
  // The fields of one of the project's reusable blocks (reusableBlocks.ts): they sit in a
  // block type wherever they're used, so no blocks, nothing translatable or unique, and
  // no global fields (kept one level deep, like a global field's).
  isBlock?: boolean;
}

export function validateSchema(input: unknown, opts: ValidateSchemaOptions = {}): { schema: FieldDef[] | null; issues: SchemaIssue[] } {
  const parsed = z.array(fieldDefSchema).check(z.minLength(1, 'Add at least one field')).safeParse(input);
  if (!parsed.success) {
    return {
      schema: null,
      issues: parsed.error.issues.map(i => ({ path: i.path as (string | number)[], message: i.message })),
    };
  }

  const issues: SchemaIssue[] = [];
  let total = 0;
  let libraryFields = 0;

  // inBlocks: inside a block type, where another blocks field isn't allowed. where.list: the
  // fields are directly in a list of groups; where.outer: inside a list or a block (or a
  // global field's, section's or reusable block's fields), at any depth; where.translated:
  // in a translatable group.
  const walk = (fields: FieldDef[], path: (string | number)[], depth: number, inBlocks = false, where: Where = {}) => {
    const seen = new Set<string>();
    fields.forEach((f, i) => {
      const at = (...rest: (string | number)[]) => [...path, i, ...rest];
      total++;
      if (ID_FIELD_TYPES.includes(f.type)) idFieldIssues(f, fields.slice(0, i), fields, where, !!(opts.isGlobalField || opts.isSection || opts.isBlock)).forEach(([k, message]) => issues.push({ path: at(...k.split('.')), message }));

      if (seen.has(f.uid)) issues.push({ path: at('uid'), message: `Another field here already uses "${f.uid}"` });
      seen.add(f.uid);
      // An Auto ID is an item's ID, so it may be called that (it only goes in a list of groups).
      if (RESERVED_UIDS.includes(f.uid) && !(f.uid === 'id' && f.type === 'auto_id')) issues.push({ path: at('uid'), message: `"${f.uid}" is reserved` });

      if (f.required && f.type === 'boolean') {
        issues.push({ path: at('required'), message: 'A checkbox always has a value, so it cannot be required' });
      }
      if (f.multiple && f.type === 'boolean') {
        issues.push({ path: at('multiple'), message: 'A checkbox cannot hold multiple values' });
      }
      if (f.localized && (path.length > 0 || opts.isSection || opts.isBlock)) {
        issues.push({ path: at('localized'), message: 'Only top-level fields can be translatable; make the group translatable instead' });
      }
      if (f.multiple && f.type === 'rich_text') {
        issues.push({ path: at('multiple'), message: 'Rich text can’t hold multiple values; use a blocks field for repeating sections' });
      }
      if (f.multiple && f.type === 'table') {
        issues.push({ path: at('multiple'), message: 'A table field holds one table; put it in a group with multiple items for several' });
      }
      if (f.multiple && f.type === 'diagram') {
        issues.push({ path: at('multiple'), message: 'A diagram field holds one diagram; put it in a group with multiple items for several' });
      }
      if (f.multiple && (f.type === 'text' || f.type === 'multiline') && f.options?.markdown) {
        issues.push({ path: at('multiple'), message: 'Markdown text holds one value; put it in a group with multiple items for several' });
      }
      if ((f.type === 'text' || f.type === 'number') && f.unique) {
        // Entries carry one key per unique field's value (uniqueFields.ts), checked by the content type.
        const message = path.length > 0 || opts.isSection || opts.isBlock || opts.isGlobalField ? 'Only top-level fields of a content type can be unique'
          : f.multiple ? 'A unique field holds one value'
          : f.localized ? 'A unique field can’t be translatable'
          : f.type === 'text' && f.options?.markdown ? 'Markdown text can’t be unique'
          : null;
        if (message) issues.push({ path: at('unique'), message });
      }
      if (f.required && !f.multiple && (f.type === 'group' || f.type === 'global_field')) {
        issues.push({ path: at('required'), message: 'Only a group with multiple items can be required (at least one item)' });
      }

      if (f.showWhen) {
        const swIssue = showWhenProblem(f, fields);
        if (swIssue) issues.push({ path: at('showWhen'), message: swIssue });
      }

      if ('defaultValue' in f && f.defaultValue !== undefined) {
        const defIssue = defaultValueIssue(f);
        if (defIssue) issues.push({ path: at('defaultValue'), message: defIssue });
      }

      switch (f.type) {
        case 'text': {
          const { minLength, maxLength } = f.options ?? {};
          if (minLength !== undefined && maxLength !== undefined && minLength > maxLength) {
            issues.push({ path: at('options', 'minLength'), message: 'Minimum length is greater than maximum length' });
          }
          const { format, pattern, patternMessage, slugSource, markdown } = f.options ?? {};
          if (markdown && format) issues.push({ path: at('options', 'markdown'), message: 'Markdown text can’t also have a format' });
          if (format === 'regex') {
            const problem = textPatternProblem(pattern ?? '');
            if (problem) issues.push({ path: at('options', 'pattern'), message: problem });
          } else {
            if (pattern !== undefined) issues.push({ path: at('options', 'pattern'), message: 'A pattern needs the Regex format' });
            if (patternMessage !== undefined) issues.push({ path: at('options', 'patternMessage'), message: 'A pattern message needs the Regex format' });
          }
          if (slugSource !== undefined) {
            if (format !== 'slug') issues.push({ path: at('options', 'slugSource'), message: 'Generate from field needs the Slug format' });
            else if (f.multiple) issues.push({ path: at('options', 'slugSource'), message: 'A multi-value slug field can’t be generated from another field' });
            else if (slugSource === f.uid) issues.push({ path: at('options', 'slugSource'), message: 'A slug field can’t be generated from itself' });
            else {
              const source = fields.find(s => s.uid === slugSource);
              if (!source || source.type !== 'text' || source.multiple) {
                issues.push({ path: at('options', 'slugSource'), message: 'Choose a single-line text field at the same level' });
              }
            }
          }
          break;
        }
        case 'number': {
          const { min, max } = f.options ?? {};
          if (min !== undefined && max !== undefined && min > max) {
            issues.push({ path: at('options', 'min'), message: 'Minimum is greater than maximum' });
          }
          break;
        }
        case 'date': {
          const { min, max, includeTime } = f.options ?? {};
          const check = includeTime ? isValidDateTime : isValidDate;
          const hint = includeTime ? 'Use a valid ISO-8601 date and time' : 'Use a valid date (YYYY-MM-DD)';
          if (min !== undefined && !check(min)) issues.push({ path: at('options', 'min'), message: hint });
          if (max !== undefined && !check(max)) issues.push({ path: at('options', 'max'), message: hint });
          if (min && max && check(min) && check(max)) {
            const minVal = includeTime ? normalizeDateTime(min)! : min;
            const maxVal = includeTime ? normalizeDateTime(max)! : max;
            if (minVal > maxVal) issues.push({ path: at('options', 'min'), message: 'Earliest date is after latest date' });
          }
          break;
        }
        case 'select': {
          const values = new Set<string>();
          f.options.choices.forEach((c, ci) => {
            if (values.has(c.value)) issues.push({ path: at('options', 'choices', ci, 'value'), message: `Duplicate choice value "${c.value}"` });
            values.add(c.value);
          });
          break;
        }
        case 'group':
          if (f.multiple && (f.localized || where.translated) && f.fields.some(c => c.type === 'auto_id')) {
            issues.push({ path: at(f.localized ? 'localized' : 'type'), message: 'A list with Auto IDs can’t be translatable' });
          }
          if (depth >= SCHEMA_LIMITS.maxDepth) {
            issues.push({ path: at('fields'), message: `Groups can be nested at most ${SCHEMA_LIMITS.maxDepth} levels deep` });
          } else if (f.fields.length === 0) {
            issues.push({ path: at('fields'), message: 'Add at least one field to the group' });
          } else {
            walk(f.fields, at('fields'), depth + 1, inBlocks, { list: !!f.multiple, outer: where.outer || where.list, translated: where.translated || !!f.localized });
          }
          break;
        case 'blocks': {
          if (f.multiple) issues.push({ path: at('multiple'), message: 'A blocks field is always a list' });
          if (opts.isSection) { issues.push({ path: at('type'), message: 'A section can’t contain a blocks field' }); break; }
          if (inBlocks) { issues.push({ path: at('type'), message: 'A block can’t contain another blocks field' }); break; }
          if (opts.isGlobalField) { issues.push({ path: at('type'), message: 'A global field can’t contain a blocks field' }); break; }
          if (depth >= SCHEMA_LIMITS.maxDepth) { issues.push({ path: at('blocks'), message: `Fields can be nested at most ${SCHEMA_LIMITS.maxDepth} levels deep` }); break; }
          if (f.library) {
            // Its pages are what the entry editor navigates, so it sits at the top, once.
            if (path.length > 0) issues.push({ path: at('library'), message: 'Only a top-level blocks field can use the team’s sections' });
            else if (++libraryFields > 1) issues.push({ path: at('library'), message: 'Only one field can use the team’s sections' });
          } else if (f.blocks.length === 0) {
            issues.push({ path: at('blocks'), message: 'Add at least one block type' });
          }
          const blockUids = new Set<string>();
          f.blocks.forEach((b, bi) => {
            total++;
            if (blockUids.has(b.uid)) issues.push({ path: at('blocks', bi, 'uid'), message: `Another block type here already uses "${b.uid}"` });
            blockUids.add(b.uid);
            if (b.fields.length === 0) issues.push({ path: at('blocks', bi, 'fields'), message: 'Add at least one field to the block' });
            else walk(b.fields, at('blocks', bi, 'fields'), depth + 1, true, { outer: true });
            const titleIssue = b.titleField === undefined ? null : blockTitleProblem(b.fields, b.titleField);
            if (titleIssue) issues.push({ path: at('blocks', bi, 'titleField'), message: titleIssue });
          });
          break;
        }
        case 'table': {
          const seen = new Set<string>();
          f.options?.columns?.forEach((c, ci) => {
            if (seen.has(c.toLowerCase())) issues.push({ path: at('options', 'columns', ci), message: `"${c}" is listed twice` });
            seen.add(c.toLowerCase());
          });
          break;
        }
        case 'taxonomy': {
          if (opts.isSection) { issues.push({ path: at('type'), message: 'A section is shared by the team’s projects, so it can’t use one project’s taxonomies' }); break; }
          if (opts.taxonomies && !opts.taxonomies.includes(f.taxonomy)) {
            issues.push({ path: at('taxonomy'), message: `There's no taxonomy "${f.taxonomy}"` });
          }
          const { minItems, maxItems } = f.options ?? {};
          if (!f.multiple && (minItems !== undefined || maxItems !== undefined)) {
            issues.push({ path: at('options', minItems !== undefined ? 'minItems' : 'maxItems'), message: 'Minimum and maximum items only apply when multiple values are allowed' });
          } else if (minItems !== undefined && maxItems !== undefined && minItems > maxItems) {
            issues.push({ path: at('options', 'minItems'), message: 'Minimum items is greater than maximum items' });
          }
          break;
        }
        case 'reference': {
          if (opts.isSection) { issues.push({ path: at('type'), message: 'A section is shared by the team’s projects, so it can’t link to one project’s entries' }); break; }
          const seen = new Set<string>();
          f.refTo.forEach((uid, ri) => {
            if (seen.has(uid)) issues.push({ path: at('refTo', ri), message: `"${uid}" is listed twice` });
            else if (opts.contentTypes && !opts.contentTypes.includes(uid)) issues.push({ path: at('refTo', ri), message: `There's no content type "${uid}"` });
            seen.add(uid);
          });
          break;
        }
        case 'global_field':
          if (opts.isSection) {
            issues.push({ path: at('globalFieldUid'), message: 'A section is shared by the team’s projects, so it can’t use one project’s global fields' });
          } else if (opts.isGlobalField) {
            issues.push({ path: at('globalFieldUid'), message: 'A global field cannot contain another global field' });
          } else if (opts.isBlock) {
            issues.push({ path: at('globalFieldUid'), message: 'A reusable block can’t contain a global field' });
          } else if (!opts.globalFields?.[f.globalFieldUid]) {
            issues.push({ path: at('globalFieldUid'), message: `Global field "${f.globalFieldUid}" does not exist` });
          }
          break;
      }
    });
  };

  // A section's or reusable block's fields sit inside a block type (depth 2) wherever it's used.
  const asBlock = !!(opts.isSection || opts.isBlock);
  walk(parsed.data, [], asBlock ? 2 : 1, asBlock, { outer: asBlock || !!opts.isGlobalField });
  if (total > SCHEMA_LIMITS.maxFields) {
    issues.push({ path: [], message: `A schema can have at most ${SCHEMA_LIMITS.maxFields} fields` });
  }
  return { schema: issues.length ? null : parsed.data, issues };
}

// Checks that a field's `defaultValue` is allowed and satisfies the field's own constraints.
function defaultValueIssue(f: Extract<FieldDef, { defaultValue?: unknown }>): string | null {
  const v = f.defaultValue;
  if (v === undefined) return null;
  if (f.multiple) return 'A field with multiple values can’t have a default value';
  if ((f.type === 'text' || f.type === 'number') && f.unique) return 'A unique field can’t have a default value';
  switch (f.type) {
    case 'text': {
      if (typeof v !== 'string') return 'Default value must be text';
      if (v.trim() === '') return 'Default value can’t be blank';
      const max = f.options?.maxLength ?? SCHEMA_LIMITS.textMaxLength;
      if (v.length > max) return `Default value can be at most ${max} characters`;
      if (f.options?.minLength !== undefined && v.length < f.options.minLength) return `Default value must be at least ${f.options.minLength} characters`;
      const fmt = f.options?.format;
      if (fmt === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return 'Default value must be a valid email address';
      if (fmt === 'url' && !/^https?:\/\/[^\s/?#.]+(\.[^\s/?#.]+)*(:\d+)?([/?#]\S*)?$/i.test(v)) return 'Default value must be a valid http(s) URL';
      if (fmt === 'slug' && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v)) return 'Default value must be a valid slug';
      if (fmt === 'regex' && f.options?.pattern !== undefined && matchesTextPattern(f.options.pattern, v) === false) return 'Default value doesn’t match the pattern';
      return null;
    }
    case 'multiline': {
      if (typeof v !== 'string') return 'Default value must be text';
      if (v.trim() === '') return 'Default value can’t be blank';
      const max = f.options?.maxLength ?? SCHEMA_LIMITS.multilineMaxLength;
      if (v.length > max) return `Default value can be at most ${max} characters`;
      return null;
    }
    case 'number': {
      if (typeof v !== 'number' || !Number.isFinite(v)) return 'Default value must be a number';
      if (f.options?.integer && !Number.isInteger(v)) return 'Default value must be a whole number';
      if (f.options?.min !== undefined && v < f.options.min) return `Default value must be at least ${f.options.min}`;
      if (f.options?.max !== undefined && v > f.options.max) return `Default value can be at most ${f.options.max}`;
      return null;
    }
    case 'boolean':
      return typeof v === 'boolean' ? null : 'Default value must be true or false';
    case 'select':
      return typeof v === 'string' && f.options.choices.some(c => c.value === v) ? null : 'Default value must be one of the choices';
    case 'date': {
      if (typeof v !== 'string') return 'Default value must be a date';
      const includeTime = !!f.options?.includeTime;
      const check = includeTime ? isValidDateTime : isValidDate;
      if (!check(v)) return includeTime ? 'Default value must be a valid ISO-8601 date and time' : 'Default value must be a valid date (YYYY-MM-DD)';
      const val = includeTime ? normalizeDateTime(v)! : v;
      if (f.options?.min && check(f.options.min)) {
        const minVal = includeTime ? normalizeDateTime(f.options.min)! : f.options.min;
        if (val < minVal) return `Default value must be on or after ${f.options.min}`;
      }
      if (f.options?.max && check(f.options.max)) {
        const maxVal = includeTime ? normalizeDateTime(f.options.max)! : f.options.max;
        if (val > maxVal) return `Default value must be on or before ${f.options.max}`;
      }
      return null;
    }
  }
}

interface Where { list?: boolean; outer?: boolean; translated?: boolean }

// An Auto ID, Parent ID or Child IDs field's issues, as [key under the field, message].
// `before`: the fields before it in its list, `siblings` all of them. `shared`: the schema is
// a global field's, a section's or a reusable block's.
function idFieldIssues(f: FieldDef, before: FieldDef[], siblings: FieldDef[], where: Where, shared: boolean): [string, string][] {
  const out: [string, string][] = [];
  const label = FIELD_TYPE_INFO[f.type].label;
  if (f.type === 'auto_id') {
    if (!where.list) out.push(['type', 'An Auto ID goes directly in a list of groups']);
    else if (where.outer || shared) out.push(['type', 'A list with Auto IDs can’t be inside another list, modular blocks, a global field, a section or a reusable block']);
    else if (before.some(x => x.type === 'auto_id')) out.push(['type', 'A list can have one Auto ID']);
    const prefix = prefixProblem(f.options?.prefix ?? '');
    if (prefix) out.push(['options.prefix', prefix]);
    const digits = f.options?.digits === undefined ? null : digitsProblem(f.options.digits);
    if (digits) out.push(['options.digits', digits]);
  } else if (!where.list || !siblings.some(x => x.type === 'auto_id')) {
    out.push(['type', 'Add an Auto ID to this list first']);
  } else if (before.some(x => x.type === f.type)) {
    out.push(['type', f.type === 'parent_id' ? 'A list can have one Parent ID' : 'A list can have one Child IDs field']);
  }
  if (f.multiple) out.push(['multiple', `${label} fields hold one value`]);
  if (f.required) out.push(['required', `${label} fields can’t be required`]);
  if ('unique' in f && f.unique) out.push(['unique', `${label} fields can’t be unique`]);
  if (f.localized) out.push(['localized', `${label} fields can’t be translatable`]);
  return out;
}

// Titles show as plain text in lists, tabs and file names.
const TITLE_NOT_MARKDOWN = 'The title field can’t be Markdown';

// Content-type-level rules on top of validateSchema: the title field is a required,
// single-value text field at the top level (it's the entry's display name).
export function validateTitleField(schema: FieldDef[], titleField: string): SchemaIssue[] {
  const index = schema.findIndex(f => f.uid === titleField);
  const field = schema[index];
  if (!field) return [{ path: [], message: `Title field "${titleField}" is not a top-level field` }];
  if (field.type !== 'text' || field.multiple) {
    return [{ path: [index, 'type'], message: 'The title field must be single line text with one value' }];
  }
  if (!field.required) return [{ path: [index, 'required'], message: 'The title field must be required' }];
  if (field.options?.markdown) return [{ path: [index, 'options', 'markdown'], message: TITLE_NOT_MARKDOWN }];
  return [];
}

// What's wrong with `uid` as the title of a block (or section), or null. A title is
// one line of text, at the block's top level.
export function blockTitleProblem(fields: FieldDef[], uid: string): string | null {
  const f = fields.find(x => x.uid === uid);
  if (!f) return `There's no field "${uid}" in this block`;
  if (f.type !== 'text' || f.multiple) return 'The title field must be single line text with one value';
  if (f.options?.markdown) return TITLE_NOT_MARKDOWN;
  return null;
}

// The top-level blocks field that uses the team's sections, if any.
export function libraryField(schema: FieldDef[]): BlocksField | undefined {
  return schema.find((f): f is BlocksField => f.type === 'blocks' && !!f.library);
}

// Puts the team's sections into every library blocks field of a schema (unchecked
// input: anything that isn't such a field is left as it is). The server applies it to
// every content type save, and again whenever the team's sections change.
export function withLibrarySections<T>(schema: T, sections: BlockDef[]): T {
  if (!Array.isArray(schema)) return schema;
  return schema.map(f => (f && typeof f === 'object' && f.type === 'blocks' && f.library === true ? { ...f, blocks: sections } : f)) as T;
}

// Replaces global field references with the group they stand for. The result has
// no 'global_field' entries; entry validation and form rendering work on it.
export function resolveSchema(schema: FieldDef[], globalFields: GlobalFieldMap): FieldDef[] {
  return schema.map((f): FieldDef => {
    if (f.type === 'group') return { ...f, fields: resolveSchema(f.fields, globalFields) };
    if (f.type === 'blocks') return { ...f, blocks: f.blocks.map(b => ({ ...b, fields: resolveSchema(b.fields, globalFields) })) };
    if (f.type !== 'global_field') return f;
    const gf = globalFields[f.globalFieldUid];
    return {
      uid: f.uid,
      displayName: f.displayName,
      ...(f.helpText !== undefined && { helpText: f.helpText }),
      ...(f.required !== undefined && { required: f.required }),
      ...(f.multiple !== undefined && { multiple: f.multiple }),
      ...(f.localized !== undefined && { localized: f.localized }),
      ...(f.showWhen !== undefined && { showWhen: f.showWhen }),
      ...(f.printAs !== undefined && { printAs: f.printAs }),
      type: 'group',
      fields: gf ? resolveSchema(gf.schema, globalFields) : [],
    };
  });
}

// Uids of the global fields a schema references (top level and inside groups).
export function referencedGlobalFields(schema: FieldDef[]): string[] {
  const out = new Set<string>();
  const walk = (fields: FieldDef[]) => fields.forEach(f => {
    if (f.type === 'global_field') out.add(f.globalFieldUid);
    if (f.type === 'group') walk(f.fields);
    if (f.type === 'blocks') f.blocks.forEach(b => walk(b.fields));
  });
  walk(schema);
  return [...out];
}
// The fields an item of a blocks field can have, across its block types (the first
// block type to use a uid wins). For lookups that don't know an item's block type.
export function blockFields(f: BlocksField): FieldDef[] {
  const out: FieldDef[] = [];
  for (const b of f.blocks) for (const field of b.fields) if (!out.some(o => o.uid === field.uid)) out.push(field);
  return out;
}

// The subfields of a group or blocks field (null for other types).
export function subfields(f: FieldDef | undefined): FieldDef[] | null {
  if (f?.type === 'group') return f.fields;
  if (f?.type === 'blocks') return blockFields(f);
  return null;
}
