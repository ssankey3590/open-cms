// Unique fields (docs/design.md §4, "Validation"): no two live entries of a content type may
// share a value of a field marked `unique`. Entries carry a key per filled-in unique field
// ("<uid>:<normalized value>") in `uniqueKeys`, and a unique database index on those keys
// enforces it, so two saves at the same moment can't both take a value.
import type { FieldDef, NumberField, TextField } from './fields';

export type UniqueField = TextField | NumberField;

// The unique fields of a schema (only top-level fields can be unique).
export function uniqueFields(schema: FieldDef[]): UniqueField[] {
  return schema.filter((f): f is UniqueField => (f.type === 'text' || f.type === 'number') && !!f.unique);
}

// The key a value reserves, or null when it reserves nothing (empty, or not the field's
// type). Text is compared trimmed, in Unicode NFC and without case; numbers in one form.
export function uniqueKey(field: FieldDef, value: unknown): string | null {
  if (field.type === 'text' && field.unique && typeof value === 'string') {
    const normalized = value.normalize('NFC').trim().toLowerCase();
    return normalized ? `${field.uid}:${normalized}` : null;
  }
  if (field.type === 'number' && field.unique && typeof value === 'number' && Number.isFinite(value)) {
    return `${field.uid}:${Object.is(value, -0) ? 0 : value}`;
  }
  return null;
}

// Every key an entry's values reserve.
export function uniqueKeys(schema: FieldDef[], fields: Record<string, unknown>): string[] {
  return uniqueFields(schema).map(f => uniqueKey(f, fields[f.uid])).filter((k): k is string => k !== null);
}

// The uid of the field a key belongs to.
export const uniqueKeyField = (key: string) => key.slice(0, key.indexOf(':'));

// Changes whenever the keys entries reserve could change (a field made unique or not,
// renamed, or of another type), so a content type save knows to recompute them.
export function uniqueSignature(schema: FieldDef[]): string {
  return uniqueFields(schema).map(f => `${f.uid}:${f.type}`).join(',');
}
