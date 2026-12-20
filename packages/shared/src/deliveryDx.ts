// Delivery DX helpers: REST field projection (only / except), search limits, and
// Sync / Delta API types shared between server, client, and generated TypeScript types.
import type { FieldDef } from './fields';

export const SYNC_PAGE_LIMIT = 100;
export const MAX_PROJECTION_FIELDS = 50;
export const DELIVERY_SEARCH_MAX_LENGTH = 200;

export type FieldProjection = { mode: 'only' | 'except'; fields: string[] } | null;

const FIELD_UID_RE = /^[a-z][a-z0-9_]*$/;

export function parseFieldProjection(only?: string, except?: string): { projection: FieldProjection; error?: string } {
  const hasOnly = typeof only === 'string' && only.trim().length > 0;
  const hasExcept = typeof except === 'string' && except.trim().length > 0;
  if (hasOnly && hasExcept) {
    return { projection: null, error: 'Use either only or except, not both' };
  }
  if (!hasOnly && !hasExcept) return { projection: null };

  const mode: 'only' | 'except' = hasOnly ? 'only' : 'except';
  const raw = (hasOnly ? only! : except!).split(',').map(s => s.trim()).filter(Boolean);
  if (raw.length === 0) return { projection: null };

  const seen = new Set<string>();
  const fields: string[] = [];
  for (const part of raw) {
    if (!FIELD_UID_RE.test(part)) {
      return { projection: null, error: `"${part}" isn't a valid field uid` };
    }
    if (!seen.has(part)) {
      seen.add(part);
      fields.push(part);
    }
  }
  if (fields.length > MAX_PROJECTION_FIELDS) {
    return { projection: null, error: `Project at most ${MAX_PROJECTION_FIELDS} fields` };
  }
  return { projection: { mode, fields } };
}

export function validateFieldProjection(projection: FieldProjection, schema: FieldDef[]): string | null {
  if (!projection) return null;
  const allowed = new Set(schema.map(f => f.uid));
  for (const uid of projection.fields) {
    if (!allowed.has(uid)) return `There's no field "${uid}"`;
  }
  return null;
}

export function projectFields<T extends Record<string, unknown>>(
  fields: T,
  schema: FieldDef[],
  projection: FieldProjection,
): Record<string, unknown> {
  if (!projection) return fields;
  const schemaUids = new Set(schema.map(f => f.uid));
  const picked = new Set(projection.fields);
  const out: Record<string, unknown> = {};
  if (projection.mode === 'only') {
    for (const uid of projection.fields) {
      if (schemaUids.has(uid) && Object.prototype.hasOwnProperty.call(fields, uid)) {
        out[uid] = fields[uid];
      }
    }
    return out;
  }
  for (const [k, v] of Object.entries(fields)) {
    if (!picked.has(k)) out[k] = v;
  }
  return out;
}

export interface SyncEntryItem<C extends string = string, F = Record<string, unknown>> {
  type: 'entry';
  id: string;
  contentType: C;
  title: string;
  version: number;
  publishedAt: string;
  locale?: string;
  fields: F;
}

export interface SyncDeletedEntryItem {
  type: 'deleted_entry';
  id: string;
  contentType: string;
  deletedAt: string;
}

export type SyncItem<C extends string = string, F = Record<string, unknown>> =
  | SyncEntryItem<C, F>
  | SyncDeletedEntryItem;

export interface SyncResponse<C extends string = string, F = Record<string, unknown>> {
  items: SyncItem<C, F>[];
  nextPageToken?: string;
  syncToken: string;
  hasMore: boolean;
}
