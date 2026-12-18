// Compares two versions of a schema so the builder can warn before a save that
// could hide existing data or make existing entries invalid. Fields are matched by
// uid within each level: a renamed uid is a removal plus an addition.
import { formatId } from './autoIds';
import type { FieldDef } from './fields';

export interface SchemaChange {
  path: string;          // display path, e.g. 'Contacts › Email'
  message: string;
  breaking: boolean;
  removed?: string[];    // a removed field or block type: its uid chain (shared/fieldMoves.ts)
}

export function diffSchemas(before: FieldDef[], after: FieldDef[]): SchemaChange[] {
  const changes: SchemaChange[] = [];

  const walk = (a: FieldDef[], b: FieldDef[], prefix: string, chain: string[]) => {
    const byUid = new Map(a.map(f => [f.uid, f]));
    const label = (f: FieldDef) => (prefix ? `${prefix} › ${f.displayName}` : f.displayName);
    const add = (f: FieldDef, message: string, breaking: boolean, removed?: string[]) =>
      changes.push({ path: label(f), message, breaking, ...(removed && { removed }) });

    for (const old of a) {
      if (!b.some(f => f.uid === old.uid)) add(old, `Removed (uid "${old.uid}"). Existing values will be hidden.`, true, [...chain, old.uid]);
    }

    for (const f of b) {
      const old = byUid.get(f.uid);
      if (!old) {
        add(f, f.required ? 'Added as required. Existing entries will need a value.' : 'Added', !!f.required);
        continue;
      }
      if (old.type !== f.type) {
        add(f, `Type changed from ${old.type} to ${f.type}. Existing values may no longer be valid.`, true);
        continue;
      }
      if (!!old.multiple !== !!f.multiple) {
        add(f, f.multiple ? 'Changed to allow multiple values' : 'Changed to a single value', true);
      }
      if (!old.required && f.required) add(f, 'Now required. Existing entries may be missing a value.', true);
      if (!isUnique(old) && isUnique(f)) add(f, 'Now unique. No two entries may share a value.', false);
      if (old.displayName !== f.displayName) add(f, `Renamed from "${old.displayName}"`, false);

      for (const message of tightened(old, f)) add(f, message, true);

      if (old.type === 'group' && f.type === 'group') walk(old.fields, f.fields, label(f), [...chain, f.uid]);
      if (old.type === 'blocks' && f.type === 'blocks') {
        for (const ob of old.blocks) {
          const nb = f.blocks.find(b => b.uid === ob.uid);
          if (!nb) add(f, `Block type "${ob.displayName}" removed (uid "${ob.uid}"). Existing blocks of that type are kept in drafts, but must be removed before review or publishing.`, true, [...chain, f.uid, ob.uid]);
          else walk(ob.fields, nb.fields, `${label(f)} › ${nb.displayName}`, [...chain, f.uid, nb.uid]);
        }
        for (const nb of f.blocks) if (!old.blocks.some(b => b.uid === nb.uid)) add(f, `Block type "${nb.displayName}" added`, false);
      }
    }
  };

  walk(before, after, '', []);
  return changes;
}

// Constraint changes that existing values might not satisfy.
function tightened(old: FieldDef, f: FieldDef): string[] {
  const out: string[] = [];
  const lower = (name: string, o?: number, n?: number) => {
    if (n !== undefined && (o === undefined || n > o)) out.push(`${name} raised to ${n}`);
  };
  const upper = (name: string, o?: number, n?: number) => {
    if (n !== undefined && (o === undefined || n < o)) out.push(`${name} lowered to ${n}`);
  };

  if (old.type === 'text' && f.type === 'text') {
    lower('Minimum length', old.options?.minLength, f.options?.minLength);
    upper('Maximum length', old.options?.maxLength, f.options?.maxLength);
    if (f.options?.format === 'regex') {
      if (old.options?.format !== 'regex' || f.options.pattern !== old.options.pattern) out.push(`Now requires the pattern ${f.options.pattern ?? ''}`);
    } else if (f.options?.format && f.options.format !== old.options?.format) out.push(`Now requires the ${f.options.format} format`);
  }
  if (old.type === 'multiline' && f.type === 'multiline') {
    upper('Maximum length', old.options?.maxLength, f.options?.maxLength);
  }
  if (old.type === 'number' && f.type === 'number') {
    lower('Minimum', old.options?.min, f.options?.min);
    upper('Maximum', old.options?.max, f.options?.max);
    if (f.options?.integer && !old.options?.integer) out.push('Now requires whole numbers');
  }
  if (old.type === 'date' && f.type === 'date') {
    if (!!old.options?.includeTime !== !!f.options?.includeTime) {
      out.push(f.options?.includeTime
        ? 'Now includes time (ISO 8601). Existing date-only values may no longer be valid.'
        : 'Changed to date only (YYYY-MM-DD). Existing date-time values may no longer be valid.');
    }
    const [om, nm, oM, nM] = [old.options?.min, f.options?.min, old.options?.max, f.options?.max];
    if (nm && (!om || nm > om)) out.push(`Earliest date moved to ${nm}`);
    if (nM && (!oM || nM < oM)) out.push(`Latest date moved to ${nM}`);
  }
  if (old.type === 'reference' && f.type === 'reference') {
    const dropped = old.refTo.filter(uid => !f.refTo.includes(uid));
    if (dropped.length) out.push(`No longer links to ${dropped.join(', ')}`);
  }
  if (old.type === 'select' && f.type === 'select') {
    const kept = new Set(f.options.choices.map(c => c.value));
    const removed = old.options.choices.filter(c => !kept.has(c.value)).map(c => c.value);
    if (removed.length) out.push(`Choices removed: ${removed.join(', ')}`);
  }
  if (old.type === 'taxonomy' && f.type === 'taxonomy') {
    if (old.taxonomy !== f.taxonomy) out.push(`Now uses taxonomy "${f.taxonomy}" instead of "${old.taxonomy}"`);
    lower('Minimum items', old.options?.minItems, f.options?.minItems);
    upper('Maximum items', old.options?.maxItems, f.options?.maxItems);
  }
  if (old.type === 'table' && f.type === 'table') {
    upper('Maximum rows', old.options?.maxRows, f.options?.maxRows);
    const [oc, nc] = [old.options?.columns, f.options?.columns];
    if (nc && (!oc || oc.join('\u0000') !== nc.join('\u0000'))) {
      out.push(`Columns are now ${nc.join(', ')}. Existing tables are fitted to them (by column name) when edited, and must match before review or publishing.`);
    }
  }
  if (old.type === 'auto_id' && f.type === 'auto_id') {
    // Saving rewrites every entry's IDs (and the Parent and Child IDs pointing at them).
    const [o, n] = [old.options ?? {}, f.options ?? {}];
    const next = { prefix: n.prefix ?? '', digits: n.digits ?? 1 };
    if ((o.prefix ?? '') !== next.prefix || (o.digits ?? 1) !== next.digits) {
      out.push(`Now writes IDs like ${formatId(next, n.start ?? 1)}: existing IDs will be rewritten`);
    }
    if ((o.start ?? 1) !== (n.start ?? 1)) out.push(`Now starts at ${n.start ?? 1}: existing IDs will be numbered again`);
  }
  if (old.type === 'global_field' && f.type === 'global_field' && old.globalFieldUid !== f.globalFieldUid) {
    out.push(`Now uses global field "${f.globalFieldUid}" instead of "${old.globalFieldUid}"`);
  }
  return out;
}

const isUnique = (f: FieldDef) => (f.type === 'text' || f.type === 'number') && !!f.unique;
