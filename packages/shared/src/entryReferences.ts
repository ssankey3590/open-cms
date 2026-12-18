// Entry duplication, incoming references ("Where used"), and reference-aware publishing.
import { BLOCK_KEY, SCHEMA_LIMITS, type FieldDef } from './fields';
import { ENTRY_ID_PATTERN, type EntryValues } from './entries';
import type { Translations } from './locales';
import type { WorkflowStage } from './workflow';

export const PUBLISH_CHECK_MAX_DEPTH = 3;

export type PublishRefStatus = 'published' | 'unpublished' | 'outdated' | 'missing' | 'trashed';

export interface PublishCheckItem {
  id: string;
  title: string;
  contentType: { uid: string; title: string };
  workflowStage: WorkflowStage;
  stageName: string;
  version: number;
  publishedVersion: number | null;
  status: PublishRefStatus;
  depth: number;
  canPublish: boolean;
  ready: boolean;
  problem?: string;
}

export interface IncomingReferenceItem {
  id: string;
  title: string;
  contentType: { uid: string; title: string };
  workflowStage: WorkflowStage;
  stageName: string;
  publishedIn: string[];
  paths: string[];
}

export interface PublishCheckSummary {
  unpublished: number;
  outdated: number;
  blocked: number;
  publishable: number;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function cloneValue(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(cloneValue);
  if (isPlainObject(v)) return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, cloneValue(val)]));
  return v;
}

// Appends " (copy)" to a title, trimming to respect maxLength when set.
export function duplicateTitle(title: string, maxLength: number = SCHEMA_LIMITS.textMaxLength): string {
  const trimmed = title.trim();
  if (!trimmed) return '';
  const suffix = ' (copy)';
  if (trimmed.length + suffix.length <= maxLength) return `${trimmed}${suffix}`;
  const keep = Math.max(0, maxLength - suffix.length);
  return `${trimmed.slice(0, keep).trimEnd()}${suffix}`.slice(0, maxLength);
}

// Recursively clones field values while dropping references not in `validRefIds` (when provided).
function cleanReferences(schema: FieldDef[], values: EntryValues, validRefIds: ReadonlySet<string> | undefined, counter: { dropped: number }): EntryValues {
  const out: EntryValues = {};
  for (const [k, v] of Object.entries(values)) out[k] = cloneValue(v);
  if (!validRefIds) return out;

  for (const f of schema) {
    const v = out[f.uid];
    if (v === undefined || v === null) continue;
    if (f.type === 'reference') {
      if (f.multiple) {
        if (Array.isArray(v)) {
          const kept: unknown[] = [];
          for (const item of v) {
            if (typeof item === 'string' && ENTRY_ID_PATTERN.test(item) && !validRefIds.has(item)) counter.dropped++;
            else kept.push(item);
          }
          out[f.uid] = kept;
        }
      } else if (typeof v === 'string' && ENTRY_ID_PATTERN.test(v) && !validRefIds.has(v)) {
        out[f.uid] = '';
        counter.dropped++;
      }
    } else if (f.type === 'group') {
      if (f.multiple && Array.isArray(v)) {
        out[f.uid] = v.map(item => (isPlainObject(item) ? cleanReferences(f.fields, item, validRefIds, counter) : item));
      } else if (isPlainObject(v)) {
        out[f.uid] = cleanReferences(f.fields, v, validRefIds, counter);
      }
    } else if (f.type === 'blocks' && Array.isArray(v)) {
      out[f.uid] = v.map(block => {
        if (!isPlainObject(block)) return block;
        const def = f.blocks.find(b => b.uid === block[BLOCK_KEY]);
        if (!def) return block;
        return { ...cleanReferences(def.fields, block, validRefIds, counter), [BLOCK_KEY]: block[BLOCK_KEY] };
      });
    }
  }
  return out;
}

// Prepares field values for a duplicated entry:
// - deep-clones fields
// - sets title (override or "<title> (copy)" within field maxLength)
// - clears top-level unique fields (other than titleField) so the duplicate won't clash
// - drops references not in `validRefIds` (when provided)
export function prepareDuplicateFields(
  schema: FieldDef[],
  titleField: string,
  fields: EntryValues,
  opts: { title?: string; validRefIds?: ReadonlySet<string> } = {},
): { fields: EntryValues; clearedUniqueFields: string[]; droppedReferences: number } {
  const counter = { dropped: 0 };
  const next = cleanReferences(schema, fields, opts.validRefIds, counter);

  const titleDef = schema.find(f => f.uid === titleField);
  const maxLength = titleDef?.type === 'text' ? titleDef.options?.maxLength ?? SCHEMA_LIMITS.textMaxLength : SCHEMA_LIMITS.textMaxLength;
  const origTitle = typeof next[titleField] === 'string' ? next[titleField] : '';
  next[titleField] = opts.title !== undefined ? opts.title : duplicateTitle(origTitle, maxLength);

  const clearedUniqueFields: string[] = [];
  for (const f of schema) {
    if (f.uid === titleField) continue;
    if ((f.type === 'text' || f.type === 'number') && f.unique) {
      const prev = next[f.uid];
      const hadValue = prev !== undefined && prev !== null && (typeof prev !== 'string' || prev.trim() !== '');
      if (hadValue) {
        next[f.uid] = f.type === 'number' ? null : '';
        clearedUniqueFields.push(f.uid);
      }
    }
  }

  return { fields: next, clearedUniqueFields, droppedReferences: counter.dropped };
}

// Clones translations and drops invalid references (when `validRefIds` is provided).
export function prepareDuplicateTranslations(
  schema: FieldDef[],
  translations: Translations | undefined,
  opts: { validRefIds?: ReadonlySet<string> } = {},
): Translations | undefined {
  if (!translations || Object.keys(translations).length === 0) return undefined;
  const counter = { dropped: 0 };
  const out: Translations = {};
  for (const [locale, values] of Object.entries(translations)) {
    out[locale] = cleanReferences(schema, values, opts.validRefIds, counter);
  }
  return out;
}

export function publishCheckSummary(items: PublishCheckItem[]): PublishCheckSummary {
  let unpublished = 0;
  let outdated = 0;
  let blocked = 0;
  let publishable = 0;
  for (const item of items) {
    if (item.status === 'unpublished') unpublished++;
    else if (item.status === 'outdated') outdated++;
    if (item.status === 'missing' || item.status === 'trashed') {
      blocked++;
    } else if (item.status === 'unpublished' || item.status === 'outdated') {
      if (item.canPublish && item.ready) publishable++;
      else blocked++;
    }
  }
  return { unpublished, outdated, blocked, publishable };
}
