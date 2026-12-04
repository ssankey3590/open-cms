// The team's section library (docs/design.md §4.6): block types every project of a team
// can use for flexible documents. A content type opts in with a top-level blocks field
// marked `library`; the server keeps that field's block types equal to the team's
// sections, so writers add pages (one section each) as they write, and everything that
// reads schemas (validation, templates, delivery, GraphQL, types) sees an ordinary
// blocks field.
import type { EntryValues } from './entries';
import { BLOCK_KEY, RESERVED_UIDS, SCHEMA_LIMITS, UID_PATTERN, blockTitleProblem, libraryField, toUid, validateSchema, type BlockDef, type BlocksField, type FieldDef, type SchemaIssue } from './fields';
import { MAX_FORM_STEPS, normalizeFormLayout, type FormLayout } from './formLayout';

export interface SectionDef {
  uid: string;
  title: string;
  description: string;
  titleField?: string;          // the field that names each page of this type
  fields: FieldDef[];
}

export const SECTION_LIMITS = {
  // Every section becomes a block type of each flexible content type.
  maxSections: SCHEMA_LIMITS.maxBlockTypes,
  maxDescription: 500,
} as const;

// The section's fields (paths from its field list, as validateSchema gives them) and
// its title field (path ['titleField']).
export function validateSection(fields: unknown, titleField: string | undefined): { fields: FieldDef[] | null; issues: SchemaIssue[] } {
  const result = validateSchema(fields, { isSection: true });
  if (!result.schema) return { fields: null, issues: result.issues };
  const problem = titleField === undefined ? null : blockTitleProblem(result.schema, titleField);
  if (problem) return { fields: null, issues: [{ path: ['titleField'], message: problem }] };
  return { fields: result.schema, issues: [] };
}

export const isSectionUid = (uid: string) => UID_PATTERN.test(uid);

// How a section appears as a block type of a flexible content type.
export function sectionBlock(s: SectionDef): BlockDef {
  return {
    uid: s.uid, displayName: s.title, type: 'group', fields: s.fields,
    ...(s.description && { helpText: s.description }),
    ...(s.titleField && { titleField: s.titleField }),
  };
}

// A page's name in the editor: its title field, or else its section's name.
export function pageTitle(field: BlocksField, item: unknown): string {
  const values = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
  const def = field.blocks.find(b => b.uid === values[BLOCK_KEY]);
  if (!def) {
    // Its section was removed from the team: the page keeps its values, so name it by its
    // title when it has the usual one (the title field's definition went with the section).
    const kept = typeof values.title === 'string' ? values.title.trim() : '';
    const removed = `removed section "${String(values[BLOCK_KEY])}"`;
    return kept ? `${kept} (${removed})` : removed.charAt(0).toUpperCase() + removed.slice(1);
  }
  const title = def.titleField ? values[def.titleField] : undefined;
  return (typeof title === 'string' && title.trim()) || def.displayName;
}

const title: FieldDef = { uid: 'title', displayName: 'Page title', type: 'text', required: true };
const notes: FieldDef = { uid: 'notes', displayName: 'Notes', type: 'multiline' };

// What every team starts with (new teams, and existing ones through a migration). They're
// the team's own copies from then on: team admins can change or remove them.
export const BUILT_IN_SECTIONS: readonly SectionDef[] = [
  {
    uid: 'text', title: 'Text', description: 'A page of formatted text: paragraphs, headings, lists and links',
    titleField: 'title', fields: [title, { uid: 'body', displayName: 'Text', type: 'rich_text' }],
  },
  {
    uid: 'table', title: 'Table', description: 'A table, typed in or imported from a spreadsheet, with notes',
    titleField: 'title', fields: [title, { uid: 'table', displayName: 'Table', type: 'table' }, notes],
  },
  {
    uid: 'diagram', title: 'Diagram', description: 'A draw.io diagram, with notes',
    titleField: 'title', fields: [title, { uid: 'diagram', displayName: 'Diagram', type: 'diagram' }, notes],
  },
  {
    uid: 'image', title: 'Image', description: 'An image from the project’s files, with notes',
    titleField: 'title', fields: [title, { uid: 'image', displayName: 'Image', type: 'asset', options: { kind: 'image' } }, notes],
  },
  {
    uid: 'key_facts', title: 'Key facts', description: 'A list of short facts, each an item and its detail, printed as a table',
    titleField: 'title', fields: [title, {
      uid: 'facts', displayName: 'Facts', type: 'group', multiple: true, fields: [
        { uid: 'item', displayName: 'Item', type: 'text' },
        { uid: 'detail', displayName: 'Detail', type: 'text' },
      ],
    }],
  },
];
// ── From a flexible document to a fixed content type ─────────────────────────

export interface FixedShape {
  schema: FieldDef[];
  formLayout: FormLayout;
  fields: EntryValues;          // the entry's values, in the new shape
  skipped: string[];            // titles of pages whose section is gone (left out)
}

// A fixed content type with a flexible entry's current shape: its fixed fields as they
// are, then one group per page (named after the page, holding its section's fields but
// the page title), each in a form step of its own after the existing steps. `schema` is
// the content type's (stored) schema, `values` the entry's fields.
export function fixedShapeOf(schema: FieldDef[], layout: FormLayout | undefined, values: EntryValues): FixedShape {
  const pagesField = libraryField(schema);
  const fixed = schema.filter(f => f !== pagesField);
  const fields: EntryValues = Object.fromEntries(fixed.filter(f => f.uid in values).map(f => [f.uid, values[f.uid]]));
  const taken = new Set(fixed.map(f => f.uid));
  const groups: FieldDef[] = [];
  const steps = normalizeFormLayout(layout ?? { steps: [] }, schema).steps
    .map(s => ({ title: s.title, fields: s.fields.filter(u => u !== pagesField?.uid) }))
    .filter(s => s.fields.length > 0);
  if (steps.length === 0) steps.push({ title: 'Details', fields: fixed.map(f => f.uid) });
  const skipped: string[] = [];

  const pages = pagesField && Array.isArray(values[pagesField.uid]) ? (values[pagesField.uid] as EntryValues[]) : [];
  for (const page of pages) {
    const def = pagesField!.blocks.find(b => b.uid === page[BLOCK_KEY]);
    const title = pageTitle(pagesField!, page);
    if (!def) { skipped.push(title); continue; }
    // The page title names the group, so it isn't a field of it (unless it's all there is).
    const rest = def.fields.filter(f => f.uid !== def.titleField);
    const kept = rest.length ? rest : def.fields;
    const uid = freeUid(title, taken);
    groups.push({ uid, displayName: title.slice(0, 120), type: 'group', fields: kept, ...(def.helpText && { helpText: def.helpText }) });
    fields[uid] = Object.fromEntries(kept.filter(f => f.uid in page).map(f => [f.uid, page[f.uid]]));
    steps.push({ title: title.slice(0, 80), fields: [uid] });
  }

  const out = [...fixed, ...groups];
  // Past the step limit, the last pages share the last step (normalizeFormLayout puts them there).
  return { schema: out, formLayout: normalizeFormLayout({ steps: steps.slice(0, MAX_FORM_STEPS) }, out), fields, skipped };
}

// A field uid from a name that isn't taken (or reserved), and takes it.
function freeUid(name: string, taken: Set<string>): string {
  let base = toUid(name);
  if (RESERVED_UIDS.includes(base)) base = `${base.slice(0, 59)}_page`;
  let uid = base;
  for (let n = 2; taken.has(uid); n++) uid = `${base.slice(0, 60)}_${n}`;
  taken.add(uid);
  return uid;
}
