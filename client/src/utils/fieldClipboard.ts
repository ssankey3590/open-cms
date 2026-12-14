// The schema builder's clipboard: one copied field, with everything in it. It's kept in
// localStorage, so it reaches the builder of another content type, global field or team
// section, also in another tab or project. It's the app's own: the system clipboard
// (what Ctrl+V pastes in a text box) is left alone.
import { useEffect, useState } from 'react';
import { fieldDefSchema, type FieldDef } from '@opencms/shared';

const KEY = 'opencms-field-clipboard';
const FORMAT = 'opencms-field';

// blockType: copied from a modular blocks field (pasting prefers putting it in one).
export interface CopiedField { field: FieldDef; blockType: boolean }

export function clipText(clip: CopiedField): string {
  return JSON.stringify({ format: FORMAT, version: 1, ...clip });
}

// The copied field in a clipboard text, or null for anything else (an older format, or
// a field this version of the app doesn't know).
export function readClip(text: string | null): CopiedField | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as { format?: unknown; field?: unknown; blockType?: unknown };
    if (value?.format !== FORMAT || !value.field || typeof value.field !== 'object') return null;
    // A block type is a group with a titleField and startsSection, which a group itself can't have.
    const { titleField, startsSection, ...field } = value.field as { titleField?: unknown; startsSection?: unknown };
    const isGroup = (field as { type?: unknown }).type === 'group';
    if (titleField !== undefined && (typeof titleField !== 'string' || !isGroup)) return null;
    if (startsSection !== undefined && (typeof startsSection !== 'boolean' || !isGroup)) return null;
    if (!fieldDefSchema.safeParse(field).success) return null;
    return { field: value.field as FieldDef, blockType: value.blockType === true };
  } catch {
    return null;
  }
}

function stored(): CopiedField | null {
  try {
    return readClip(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

export function useFieldClipboard() {
  const [clip, setClip] = useState<CopiedField | null>(stored);

  // A copy made in another tab.
  useEffect(() => {
    const changed = (e: StorageEvent) => { if (e.key === KEY) setClip(readClip(e.newValue)); };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);

  const copy = (next: CopiedField) => {
    const text = clipText(next);
    try {
      localStorage.setItem(KEY, text);
    } catch {
      // Storage off: the copy still works in this page.
    }
    setClip(next);
  };

  return { clip, copy };
}
