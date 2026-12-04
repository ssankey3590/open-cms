// Which field paths a template block can use: for placeholders ({{…}}) and for blocks
// that take a list (repeat, list, table, diagram). Repeats above the block add their
// alias. Mirrors the lookup in @opencms/shared's validateTemplate.
import { hasChildren, type FieldDef, type TemplateBlock } from '@opencms/shared';
import type { BlockPath } from './blockTree';

interface Scope { alias: string; list: FieldDef }   // list: the multiple field being repeated

function fieldAt(path: string, schema: FieldDef[], scopes: Scope[]): FieldDef | null {
  const [first, ...rest] = path.split('.');
  const scope = [...scopes].reverse().find(s => s.alias === first);
  let field: FieldDef | undefined = scope ? { ...scope.list, multiple: false } as FieldDef : schema.find(f => f.uid === first);
  for (const part of rest) {
    if (!field || field.type !== 'group' || field.multiple) return null;
    field = field.fields.find(f => f.uid === part);
  }
  return field ?? null;
}

// The repeats enclosing the block at `path` (not counting the block itself).
export function scopesAt(layout: TemplateBlock[], path: BlockPath, schema: FieldDef[]): Scope[] {
  const scopes: Scope[] = [];
  let list = layout;
  for (const i of path.slice(0, -1)) {
    const b = list[i];
    if (!b || !hasChildren(b)) break;
    if (b.type === 'repeat') {
      const field = fieldAt(b.path, schema, scopes);
      if (field?.multiple) scopes.push({ alias: b.alias, list: field });
    }
    list = b.children;
  }
  return scopes;
}

export function pathOptions(schema: FieldDef[], scopes: Scope[]): { values: string[]; lists: string[] } {
  const values: string[] = [];
  const lists: string[] = [];
  const walk = (f: FieldDef, p: string) => {
    if (f.multiple) { lists.push(p); values.push(p); return; }
    if (f.type === 'group') f.fields.forEach(c => walk(c, `${p}.${c.uid}`));
    else values.push(p);
  };
  for (const s of scopes) {
    values.push(`${s.alias}.$index`);
    if (s.list.type === 'group') s.list.fields.forEach(c => walk(c, `${s.alias}.${c.uid}`));
    else values.push(s.alias);
  }
  schema.forEach(f => walk(f, f.uid));
  return { values, lists };
}

// The subfields of the list a block points at (for a diagram's "from" and "to").
export function itemFields(path: string, schema: FieldDef[], scopes: Scope[]): FieldDef[] {
  const f = fieldAt(path, schema, scopes);
  return f?.multiple && f.type === 'group' ? f.fields : [];
}