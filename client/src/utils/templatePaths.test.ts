import { describe, expect, it } from 'vitest';
import type { FieldDef, TemplateBlock } from '@opencms/shared';
import {
  blockVariableAction,
  filterVariables,
  itemFields,
  pathOptions,
  scopesAt,
  templateVariables,
} from './templatePaths';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  {
    uid: 'owner',
    displayName: 'Owner',
    type: 'group',
    fields: [{ uid: 'email', displayName: 'Email', type: 'text' }],
  },
  {
    uid: 'contacts',
    displayName: 'Contacts',
    type: 'group',
    multiple: true,
    fields: [
      { uid: 'name', displayName: 'Name', type: 'text' },
      { uid: 'role', displayName: 'Role', type: 'text' },
    ],
  },
  {
    uid: 'parts',
    displayName: 'Parts',
    type: 'blocks',
    blocks: [
      {
        uid: 'quote',
        displayName: 'Quote',
        type: 'group',
        fields: [{ uid: 'text', displayName: 'Quote text', type: 'text' }],
      },
      {
        uid: 'bullets',
        displayName: 'Bullet list',
        type: 'group',
        fields: [{ uid: 'items', displayName: 'Items', type: 'text', multiple: true }],
      },
    ],
  },
];

describe('templatePaths', () => {
  it('discovers both multiple fields and modular blocks fields as lists', () => {
    const opts = pathOptions(schema, []);
    expect(opts.lists).toEqual(['contacts', 'parts']);
    expect(opts.values).toContain('title');
    expect(opts.values).toContain('owner.email');
    expect(opts.values).toContain('contacts');
    expect(opts.values).toContain('parts');
  });

  it('tracks repeat scopes over modular blocks and exposes $index, $block, and block subfields', () => {
    const layout: TemplateBlock[] = [
      {
        type: 'repeat',
        path: 'parts',
        alias: 'part',
        children: [{ type: 'text', text: '{{part.text}}' }],
      },
    ];
    const scopes = scopesAt(layout, [0, 0], schema);
    expect(scopes).toHaveLength(1);
    const catalog = templateVariables(schema, scopes);
    const scopePaths = catalog.inScope.map(v => v.path);
    expect(scopePaths).toContain('part.$index');
    expect(scopePaths).toContain('part.$block');
    expect(scopePaths).toContain('part.text');
    expect(scopePaths).toContain('part.items');

    const blockVar = catalog.inScope.find(v => v.path === 'part.$block');
    expect(blockVar?.blockTypes).toEqual([
      { uid: 'quote', displayName: 'Quote' },
      { uid: 'bullets', displayName: 'Bullet list' },
    ]);
    // Nested list inside a block type also appears in lists.
    expect(catalog.lists.map(v => v.path)).toContain('part.items');
  });

  it('exposes the current table block row alias in scope for column placeholders', () => {
    const tableBlock: TemplateBlock = {
      type: 'table',
      path: 'contacts',
      alias: 'person',
      columns: [{ header: 'Name', text: '{{person.name}}' }],
    };
    const catalog = templateVariables(schema, [], tableBlock);
    expect(catalog.inScope.map(v => v.path)).toEqual(['person.$index', 'person.name', 'person.role']);
  });

  it('filters variables by path, display label, or field type', () => {
    const catalog = templateVariables(schema, []);
    const byLabel = filterVariables(catalog, 'Email');
    expect(byLabel.fields.map(v => v.path)).toEqual(['owner.email']);
    expect(byLabel.lists).toEqual([]);

    const byType = filterVariables(catalog, 'blocks');
    expect(byType.lists.map(v => v.path)).toEqual(['parts']);
  });

  it('chooses contextual click actions based on the selected template block', () => {
    const catalog = templateVariables(schema, []);
    const contacts = catalog.lists.find(v => v.path === 'contacts')!;
    const title = catalog.fields.find(v => v.path === 'title')!;

    expect(blockVariableAction({ type: 'repeat', path: '', alias: 'item', children: [] }, contacts).kind).toBe('setPath');
    expect(blockVariableAction({ type: 'text', text: '' }, title).kind).toBe('insertPlaceholder');
    expect(blockVariableAction({ type: 'heading', level: 1, text: '' }, title).kind).toBe('insertPlaceholder');
    expect(blockVariableAction({ type: 'if', path: '', children: [] }, title).kind).toBe('setPath');
    expect(blockVariableAction(undefined, title).kind).toBe('copy');
  });

  it('returns group subfields for diagram itemFields', () => {
    expect(itemFields('contacts', schema, []).map(f => f.uid)).toEqual(['name', 'role']);
  });
});
