// Auto IDs: numbers the items of one list (a group with multiple items) within one entry,
// like "CAD-7", plus the Parent ID / Child IDs fields that point at other items of the
// same list. The server and the form share this code, so both number items the same way.
import { describe, expect, it } from 'vitest';
import type { FieldDef } from './fields';
import {
  assignIds,
  formatId,
  idListOf,
  idNumber,
  idProblems,
  parentProblems,
  prefixProblem,
  recountIds,
  withChildIds,
  type IdList,
} from './autoIds';

const tasksField = (options: object = { prefix: 'CAD-' }): FieldDef => ({
  uid: 'tasks', displayName: 'Tasks', type: 'group', multiple: true, fields: [
    { uid: 'id', displayName: 'ID', type: 'auto_id', options },
    { uid: 'parent', displayName: 'Parent', type: 'parent_id' },
    { uid: 'children', displayName: 'Children', type: 'child_ids' },
    { uid: 'name', displayName: 'Name', type: 'text' },
  ],
} as unknown as FieldDef);

const list = (options: object = { prefix: 'CAD-' }): IdList => idListOf(tasksField(options))!;
const ids = (items: { id?: unknown }[]) => items.map(i => i.id);

// The prefix ("CAD-") is set in the content model and comes before every number; entries
// can't change it. Digits pads the number with zeros.
describe('prefixProblem', () => {
  it('accepts letters, digits, spaces and - _ . / :, or no prefix at all', () => {
    for (const prefix of ['CAD-', 'R', '', 'Item 2026/', 'a_b.c:d ', 'A'.repeat(30)]) expect(prefixProblem(prefix), prefix).toBeNull();
  });

  it('refuses other characters and prefixes over 30 characters', () => {
    const chars = 'Use only letters, digits, spaces and - _ . / :';
    expect(prefixProblem('CAD#')).toBe(chars);
    expect(prefixProblem('<b>')).toBe(chars);
    expect(prefixProblem('(a+)+')).toBe(chars);
    expect(prefixProblem('A'.repeat(31))).toBe('At most 30 characters');
  });
});

describe('formatId and idNumber', () => {
  const cad = { prefix: 'CAD-', digits: 1 };
  const cad3 = { prefix: 'CAD-', digits: 3 };

  it('writes the prefix, then the number padded with zeros to the number of digits', () => {
    expect(formatId(cad, 7)).toBe('CAD-7');
    expect(formatId(cad3, 7)).toBe('CAD-007');
    expect(formatId(cad3, 1234)).toBe('CAD-1234');
    expect(formatId({ prefix: '', digits: 1 }, 12)).toBe('12');
  });

  it('reads the number back only from an ID with the prefix, written exactly that way', () => {
    expect(idNumber(cad, 'CAD-7')).toBe(7);
    expect(idNumber(cad3, 'CAD-007')).toBe(7);
    expect(idNumber(cad3, 'CAD-1234')).toBe(1234);
    expect(idNumber({ prefix: '', digits: 1 }, '12')).toBe(12);
    expect(idNumber(cad, 'CAD-0')).toBe(0);
    for (const id of ['CAD-07', 'cad-7', 'X-7', 'CAD-', 'CAD-1x', 'XCAD-1', 'CAD-1.5', 'CAD--1', 'CAD-99999999999999999999']) {
      expect(idNumber(cad, id), id).toBeNull();
    }
    expect(idNumber(cad3, 'CAD-7')).toBeNull();
  });
});

describe('idListOf', () => {
  it('describes a list with an Auto ID, its Parent ID and Child IDs fields and its settings', () => {
    expect(list()).toEqual({ field: 'id', parent: 'parent', children: 'children', prefix: 'CAD-', digits: 1, start: 1, recount: 'manual' });
    expect(list({ prefix: 'T-', digits: 2, start: 0, recount: 'on_remove' })).toMatchObject({ prefix: 'T-', digits: 2, start: 0, recount: 'on_remove' });
    expect(list({})).toMatchObject({ prefix: '', digits: 1 });
  });

  it('is null for anything else', () => {
    expect(idListOf({ uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [{ uid: 'name', displayName: 'Name', type: 'text' }] })).toBeNull();
    expect(idListOf({ uid: 'title', displayName: 'Title', type: 'text' })).toBeNull();
  });
});

describe('assignIds (Keep IDs)', () => {
  it('numbers new items in list order from the start number', () => {
    const r = assignIds(list(), [{ id: null, name: 'A' }, { id: '', name: 'B' }, { name: 'C' }]);
    expect(ids(r.items)).toEqual(['CAD-1', 'CAD-2', 'CAD-3']);
    expect(r.counter).toBe(3);
    expect(ids(assignIds(list({ prefix: 'CAD-', digits: 3, start: 100 }), [{ id: null }]).items)).toEqual(['CAD-100']);
  });

  it('keeps the IDs items have and goes on after the highest', () => {
    const r = assignIds(list(), [{ id: 'CAD-7' }, { id: null }, { id: 'CAD-3' }, { id: null }]);
    expect(ids(r.items)).toEqual(['CAD-7', 'CAD-8', 'CAD-3', 'CAD-9']);
    expect(r.counter).toBe(9);
  });

  it('never gives out a number again, even when its item is gone', () => {
    const r = assignIds(list(), [{ id: 'CAD-1' }, { id: null }], 3);
    expect(ids(r.items)).toEqual(['CAD-1', 'CAD-4']);
    expect(r.counter).toBe(4);
    expect(assignIds(list(), [{ id: 'CAD-1' }], 3).counter).toBe(3);
  });

  it('leaves IDs that are wrong alone (idProblems reports them) and changes nothing it was given', () => {
    const items = [{ id: 'nope' }, { id: 'CAD-2' }, { id: 'CAD-2' }, { id: null }];
    const before = JSON.stringify(items);
    expect(ids(assignIds(list(), items).items)).toEqual(['nope', 'CAD-2', 'CAD-2', 'CAD-3']);
    expect(JSON.stringify(items)).toBe(before);
  });
});

describe('assignIds (Recount automatically)', () => {
  const auto = list({ prefix: 'CAD-', recount: 'on_remove' });

  it('closes the gaps a removed item leaves, keeping the IDs in order, then numbers new items', () => {
    const r = assignIds(auto, [{ id: 'CAD-5' }, { id: 'CAD-2' }, { id: null }], 5);
    expect(ids(r.items)).toEqual(['CAD-2', 'CAD-1', 'CAD-3']);
    expect(r.counter).toBe(3);
  });

  it('updates the Parent IDs and Child IDs that pointed at renumbered items', () => {
    const r = assignIds(auto, [
      { id: 'CAD-1', parent: null },
      { id: 'CAD-3', parent: 'CAD-1' },
      { id: 'CAD-4', parent: 'CAD-3' },
    ], 4);
    expect(r.items).toEqual([
      { id: 'CAD-1', parent: null, children: ['CAD-2'] },
      { id: 'CAD-2', parent: 'CAD-1', children: ['CAD-3'] },
      { id: 'CAD-3', parent: 'CAD-2', children: [] },
    ]);
  });

  it('clears the Parent IDs of a removed item instead of pointing them at the item that gets its number', () => {
    // CAD-1 was removed: its number goes to the next item, so its children have no parent now.
    const r = assignIds(auto, [
      { id: 'CAD-2', parent: 'CAD-1' },
      { id: 'CAD-3', parent: 'CAD-2' },
      { id: 'CAD-4', parent: 'CAD-1' },
    ], 4);
    expect(r.items).toEqual([
      { id: 'CAD-1', parent: null, children: ['CAD-2'] },
      { id: 'CAD-2', parent: 'CAD-1', children: [] },
      { id: 'CAD-3', parent: null, children: [] },
    ]);
    // CAD-3, the last item, was removed: a new item gets its number, not its children.
    expect(assignIds(auto, [{ id: 'CAD-1' }, { id: 'CAD-2', parent: 'CAD-3' }, { id: null }], 3).items).toEqual([
      { id: 'CAD-1', parent: null, children: [] },
      { id: 'CAD-2', parent: null, children: [] },
      { id: 'CAD-3', parent: null, children: [] },
    ]);
  });

  it('keeps Parent IDs that point at items numbered in the same save', () => {
    expect(assignIds(auto, [{ name: 'a' }, { parent: 'CAD-1', name: 'b' }]).items).toEqual([
      { id: 'CAD-1', parent: null, children: ['CAD-2'], name: 'a' },
      { id: 'CAD-2', parent: 'CAD-1', children: [], name: 'b' },
    ]);
    expect(assignIds(auto, [{ id: 'CAD-1' }, { id: null, parent: 'CAD-3' }, { id: null }], 1).items).toEqual([
      { id: 'CAD-1', parent: null, children: [] },
      { id: 'CAD-2', parent: 'CAD-3', children: [] },
      { id: 'CAD-3', parent: null, children: ['CAD-2'] },
    ]);
  });

  it('keeps a Parent ID that points at an item whose ID isn’t the list’s (idProblems reports that one)', () => {
    const r = assignIds(auto, [{ id: 'nope' }, { id: 'CAD-3', parent: 'nope' }], 3);
    expect(r.items).toEqual([
      { id: 'nope', parent: null, children: ['CAD-1'] },
      { id: 'CAD-1', parent: 'nope', children: [] },
    ]);
  });
});

describe('recountIds', () => {
  const items = [
    { id: 'CAD-2', parent: null, name: 'a' },
    { id: 'CAD-5', parent: 'CAD-2', name: 'b' },
    { id: 'CAD-9', parent: 'CAD-5', name: 'c' },
    { id: 'CAD-4', parent: 'CAD-2', name: 'd' },
  ];

  it('closes gaps keeping the IDs in order', () => {
    const r = recountIds(list(), items, 'gaps');
    expect(r.items).toEqual([
      { id: 'CAD-1', parent: null, children: ['CAD-3', 'CAD-2'], name: 'a' },
      { id: 'CAD-3', parent: 'CAD-1', children: ['CAD-4'], name: 'b' },
      { id: 'CAD-4', parent: 'CAD-3', children: [], name: 'c' },
      { id: 'CAD-2', parent: 'CAD-1', children: [], name: 'd' },
    ]);
    expect(r.counter).toBe(4);
  });

  it('numbers the items by their place in the list', () => {
    const r = recountIds(list(), items, 'order');
    expect(r.items).toEqual([
      { id: 'CAD-1', parent: null, children: ['CAD-2', 'CAD-4'], name: 'a' },
      { id: 'CAD-2', parent: 'CAD-1', children: ['CAD-3'], name: 'b' },
      { id: 'CAD-3', parent: 'CAD-2', children: [], name: 'c' },
      { id: 'CAD-4', parent: 'CAD-1', children: [], name: 'd' },
    ]);
    expect(r.counter).toBe(4);
  });

  it('counts from the start number, gives items without an ID one, and resets the counter', () => {
    const r = recountIds(list({ prefix: 'T-', digits: 2, start: 10 }), [{ id: 'T-40' }, { id: null }, { id: 'T-12' }], 'gaps');
    expect(ids(r.items)).toEqual(['T-11', 'T-12', 'T-10']);
    expect(r.counter).toBe(12);
    expect(recountIds(list(), [], 'order').counter).toBe(0);
  });
});

describe('idProblems', () => {
  it('reports IDs without the list’s prefix or digits and IDs another item already has', () => {
    expect(idProblems(list({ prefix: 'CAD-', digits: 3 }), [{ id: 'CAD-001' }, { id: 'CAD-1' }, { id: 'CAD-001' }, { id: 'X-002' }, { id: null }])).toEqual({
      '1.id': 'Should look like CAD-001',
      '2.id': 'Already used by item 1',
      '3.id': 'Should look like CAD-001',
    });
    expect(idProblems(list(), [{ id: 'CAD-1' }, { id: 'CAD-2' }])).toEqual({});
  });
});

describe('parentProblems', () => {
  it('accepts no parent or another item’s ID', () => {
    expect(parentProblems(list(), [{ id: 'CAD-1', parent: null }, { id: 'CAD-2', parent: 'CAD-1' }, { id: 'CAD-3', parent: '' }])).toEqual({});
  });

  it('refuses an unknown ID and the item itself', () => {
    expect(parentProblems(list(), [{ id: 'CAD-1', parent: 'CAD-9' }, { id: 'CAD-2', parent: 'CAD-2' }])).toEqual({
      '0.parent': 'No item has the ID CAD-9',
      '1.parent': 'An item can’t be its own parent',
    });
  });

  it('refuses loops, naming them from each item in the loop', () => {
    expect(parentProblems(list(), [
      { id: 'CAD-1', parent: 'CAD-3' },
      { id: 'CAD-2', parent: 'CAD-1' },
      { id: 'CAD-3', parent: 'CAD-2' },
      { id: 'CAD-4', parent: 'CAD-1' },
    ])).toEqual({
      '0.parent': 'This makes a loop: CAD-1 → CAD-3 → CAD-2 → CAD-1',
      '1.parent': 'This makes a loop: CAD-2 → CAD-1 → CAD-3 → CAD-2',
      '2.parent': 'This makes a loop: CAD-3 → CAD-2 → CAD-1 → CAD-3',
    });
  });
});

describe('withChildIds', () => {
  it('lists the IDs of the items whose parent each item is, in list order, replacing what was there', () => {
    expect(withChildIds(list(), [
      { id: 'CAD-1', parent: null, children: ['CAD-9'] },
      { id: 'CAD-3', parent: 'CAD-1' },
      { id: null, parent: 'CAD-1' },
      { id: 'CAD-2', parent: 'CAD-1' },
    ])).toEqual([
      { id: 'CAD-1', parent: null, children: ['CAD-3', 'CAD-2'] },
      { id: 'CAD-3', parent: 'CAD-1', children: [] },
      { id: null, parent: 'CAD-1', children: [] },
      { id: 'CAD-2', parent: 'CAD-1', children: [] },
    ]);
  });
});
