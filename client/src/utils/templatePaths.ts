// Which field paths and variables a template block can use: for placeholders ({{…}}),
// conditions, and blocks that take a list (repeat, list, table, diagram). Repeats above
// the block (and a list-backed table's own row alias) add their alias in scope.
// Mirrors the lookup in @opencms/shared's validateTemplate (including modular blocks).
import { FIELD_TYPE_INFO, hasChildren, subfields, type FieldDef, type TemplateBlock } from '@opencms/shared';
import type { BlockPath } from './blockTree';

export interface Scope {
  alias: string;
  list: FieldDef;
}

export interface TemplateVariable {
  path: string;
  label: string;
  kind: 'list' | 'value' | 'special';
  fieldType: string;
  inScope: boolean;
  scopeAlias?: string;
  blockTypes?: { uid: string; displayName: string }[];
}

export interface TemplateVariablesCatalog {
  inScope: TemplateVariable[];
  lists: TemplateVariable[];
  fields: TemplateVariable[];
  special: TemplateVariable[];
}

export type BlockVariableAction =
  | { kind: 'setPath'; label: string }
  | { kind: 'insertPlaceholder'; label: string }
  | { kind: 'copy'; label: string };

const isListField = (f: FieldDef): boolean => !!f.multiple || f.type === 'blocks';

function typeLabelOf(f: FieldDef): string {
  if (f.type === 'blocks') return 'blocks';
  const base = FIELD_TYPE_INFO[f.type]?.label.toLowerCase() ?? f.type;
  return f.multiple ? `${base} (list)` : base;
}

function fieldAt(path: string, schema: FieldDef[], scopes: Scope[]): FieldDef | null {
  if (!path) return null;
  const [first, ...rest] = path.split('.');
  const scope = [...scopes].reverse().find(s => s.alias === first);
  let field: FieldDef | undefined = scope ? ({ ...scope.list, multiple: false } as FieldDef) : schema.find(f => f.uid === first);
  let children = field ? subfields(field) : null;
  for (const part of rest) {
    if (!field || !children || (field !== scope?.list && isListField(field))) return null;
    field = children.find(f => f.uid === part);
    children = field ? subfields(field) : null;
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
      if (field && isListField(field)) scopes.push({ alias: b.alias, list: field });
    }
    list = b.children;
  }
  return scopes;
}

function activeScopesFor(schema: FieldDef[], scopes: Scope[], currentBlock?: TemplateBlock): Scope[] {
  if (currentBlock?.type === 'table' && currentBlock.path) {
    const list = fieldAt(currentBlock.path, schema, scopes);
    if (list && isListField(list)) {
      return [...scopes, { alias: currentBlock.alias || 'row', list }];
    }
  }
  return scopes;
}

// Full variable catalog for the always-visible Variables panel and rich Autocomplete pickers.
export function templateVariables(
  schema: FieldDef[],
  scopes: Scope[],
  currentBlock?: TemplateBlock,
): TemplateVariablesCatalog {
  const inScope: TemplateVariable[] = [];
  const lists: TemplateVariable[] = [];
  const fields: TemplateVariable[] = [];
  const seenInScope = new Set<string>();
  const seenLists = new Set<string>();
  const seenFields = new Set<string>();

  const pushUnique = (target: TemplateVariable[], seen: Set<string>, item: TemplateVariable) => {
    if (seen.has(item.path)) return;
    seen.add(item.path);
    target.push(item);
  };

  const walkField = (f: FieldDef, path: string, label: string, scopeAlias?: string) => {
    const inScopeFlag = !!scopeAlias;
    if (isListField(f)) {
      const listItem: TemplateVariable = {
        path,
        label,
        kind: 'list',
        fieldType: typeLabelOf(f),
        inScope: inScopeFlag,
        scopeAlias,
        ...(f.type === 'blocks' ? { blockTypes: f.blocks.map(bt => ({ uid: bt.uid, displayName: bt.displayName })) } : {}),
      };
      pushUnique(lists, seenLists, listItem);
      if (inScopeFlag) pushUnique(inScope, seenInScope, listItem);
      return;
    }
    if (f.type === 'group') {
      f.fields.forEach(c => walkField(c, `${path}.${c.uid}`, `${label} › ${c.displayName}`, scopeAlias));
      return;
    }
    const valItem: TemplateVariable = {
      path,
      label,
      kind: 'value',
      fieldType: typeLabelOf(f),
      inScope: inScopeFlag,
      scopeAlias,
    };
    if (inScopeFlag) pushUnique(inScope, seenInScope, valItem);
    else pushUnique(fields, seenFields, valItem);
  };

  for (const s of activeScopesFor(schema, scopes, currentBlock)) {
    pushUnique(inScope, seenInScope, {
      path: `${s.alias}.$index`,
      label: `${s.list.displayName} item number (1, 2, 3…)`,
      kind: 'value',
      fieldType: 'loop',
      inScope: true,
      scopeAlias: s.alias,
    });
    if (s.list.type === 'blocks') {
      pushUnique(inScope, seenInScope, {
        path: `${s.alias}.$block`,
        label: `${s.list.displayName} block type UID`,
        kind: 'value',
        fieldType: 'block type',
        inScope: true,
        scopeAlias: s.alias,
        blockTypes: s.list.blocks.map(bt => ({ uid: bt.uid, displayName: bt.displayName })),
      });
      for (const bt of s.list.blocks) {
        for (const c of bt.fields) {
          walkField(c, `${s.alias}.${c.uid}`, `${bt.displayName} › ${c.displayName}`, s.alias);
        }
      }
    } else if (s.list.type === 'group') {
      for (const c of s.list.fields) {
        walkField(c, `${s.alias}.${c.uid}`, `${s.list.displayName} › ${c.displayName}`, s.alias);
      }
    } else {
      pushUnique(inScope, seenInScope, {
        path: s.alias,
        label: `${s.list.displayName} item value`,
        kind: 'value',
        fieldType: FIELD_TYPE_INFO[s.list.type]?.label.toLowerCase() ?? s.list.type,
        inScope: true,
        scopeAlias: s.alias,
      });
    }
  }

  for (const f of schema) {
    walkField(f, f.uid, f.displayName);
  }

  const special: TemplateVariable[] = [
    {
      path: '$page',
      label: 'Current page number (headers & footers)',
      kind: 'special',
      fieldType: 'page',
      inScope: false,
    },
  ];

  return { inScope, lists, fields, special };
}

export function filterVariables(catalog: TemplateVariablesCatalog, query: string): TemplateVariablesCatalog {
  const q = query.trim().toLowerCase();
  if (!q) return catalog;
  const matches = (v: TemplateVariable) =>
    v.path.toLowerCase().includes(q)
    || v.label.toLowerCase().includes(q)
    || v.fieldType.toLowerCase().includes(q)
    || !!v.blockTypes?.some(bt => bt.uid.toLowerCase().includes(q) || bt.displayName.toLowerCase().includes(q));
  return {
    inScope: catalog.inScope.filter(matches),
    lists: catalog.lists.filter(matches),
    fields: catalog.fields.filter(matches),
    special: catalog.special.filter(matches),
  };
}

export function blockVariableAction(block: TemplateBlock | undefined, variable: TemplateVariable): BlockVariableAction {
  if (!block || variable.kind === 'special') return { kind: 'copy', label: 'Copy' };
  switch (block.type) {
    case 'repeat':
    case 'list':
    case 'diagram':
      return variable.kind === 'list' ? { kind: 'setPath', label: 'Use list' } : { kind: 'copy', label: 'Copy' };
    case 'table':
      if (!block.rows && variable.kind === 'list') return { kind: 'setPath', label: 'Use list' };
      return { kind: 'copy', label: 'Copy' };
    case 'richText':
    case 'image':
    case 'tableField':
      return variable.kind === 'value' ? { kind: 'setPath', label: 'Use field' } : { kind: 'copy', label: 'Copy' };
    case 'if':
      return { kind: 'setPath', label: 'Use field' };
    case 'heading':
    case 'text':
      return variable.kind !== 'list' ? { kind: 'insertPlaceholder', label: 'Insert' } : { kind: 'copy', label: 'Copy' };
    default:
      return { kind: 'copy', label: 'Copy' };
  }
}

export function applyVariableToBlock(block: TemplateBlock, variable: TemplateVariable): TemplateBlock | null {
  const action = blockVariableAction(block, variable);
  if (action.kind === 'setPath') {
    if (block.type === 'repeat' || block.type === 'list' || block.type === 'diagram' || block.type === 'richText' || block.type === 'image' || block.type === 'tableField' || block.type === 'if') {
      return { ...block, path: variable.path };
    }
    if (block.type === 'table' && !block.rows) {
      return { ...block, path: variable.path };
    }
    return null;
  }
  if (action.kind === 'insertPlaceholder') {
    const token = `{{${variable.path}}}`;
    if (block.type === 'heading' || block.type === 'text') {
      const sep = block.text && !/\s$/.test(block.text) ? ' ' : '';
      return { ...block, text: `${block.text}${sep}${token}` };
    }
  }
  return null;
}

export function pathOptions(schema: FieldDef[], scopes: Scope[], currentBlock?: TemplateBlock): { values: string[]; lists: string[] } {
  const catalog = templateVariables(schema, scopes, currentBlock);
  const lists = catalog.lists.map(v => v.path);
  const values = Array.from(new Set([
    ...catalog.inScope.map(v => v.path),
    ...catalog.fields.map(v => v.path),
    ...lists,
  ]));
  return { values, lists };
}

// The subfields of the list a block points at (for a diagram's "from" and "to").
export function itemFields(path: string, schema: FieldDef[], scopes: Scope[]): FieldDef[] {
  const f = fieldAt(path, schema, scopes);
  return f && isListField(f) && f.type === 'group' ? f.fields : [];
}
