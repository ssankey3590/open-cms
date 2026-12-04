import { describe, expect, it } from 'vitest';
import { checkMoves, globalFieldUses, moveChanges, moveValues, movesAt, withMovesMade, type FieldMove } from './fieldMoves';
import { resolveSchema, type FieldDef } from './fields';
import { diffSchemas } from './schemaDiff';

const text = (uid: string, displayName = uid): FieldDef => ({ uid, displayName, type: 'text' });
const group = (uid: string, fields: FieldDef[], multiple = false): FieldDef => ({ uid, displayName: uid, type: 'group', fields, ...(multiple && { multiple }) });

describe('moving values with their fields', () => {
  it('into a group and out of one', () => {
    const before = [text('title'), text('phase'), group('details', [text('owner')])];
    const after = [text('title'), group('details', [text('owner'), text('phase')])];
    expect(moveValues({ title: 'T', phase: 'Build', details: { owner: 'Ada' } }, [{ from: ['phase'], to: ['details', 'phase'] }], before, after))
      .toEqual({ title: 'T', details: { owner: 'Ada', phase: 'Build' } });
    // A group made for it when the entry has none yet; out again.
    expect(moveValues({ phase: 'Build' }, [{ from: ['phase'], to: ['details', 'phase'] }], before, after)).toEqual({ details: { phase: 'Build' } });
    expect(moveValues({ details: { owner: 'Ada', phase: 'Build' } }, [{ from: ['details', 'phase'], to: ['phase'] }], after, before))
      .toEqual({ details: { owner: 'Ada' }, phase: 'Build' });
  });

  it('item by item within a list, and with a new uid', () => {
    const before = [group('contacts', [text('name'), text('email'), group('extra', [])], true)];
    const after = [group('contacts', [text('name'), group('extra', [text('mail')])], true)];
    const values = { contacts: [{ name: 'Ada', email: 'a@x' }, { name: 'Grace', email: 'g@x' }, { name: 'Alan' }] };
    expect(moveValues(values, [{ from: ['contacts', 'email'], to: ['contacts', 'extra', 'mail'] }], before, after)).toEqual({
      contacts: [{ name: 'Ada', extra: { mail: 'a@x' } }, { name: 'Grace', extra: { mail: 'g@x' } }, { name: 'Alan' }],
    });
    expect(values.contacts[0]).toEqual({ name: 'Ada', email: 'a@x' });   // the input is left alone
  });

  it('into a list’s first item (made if needed), and out of it', () => {
    const before = [text('phase'), group('revisions', [text('revision')], true)];
    const after = [group('revisions', [text('revision'), text('phase')], true)];
    const into: FieldMove[] = [{ from: ['phase'], to: ['revisions', 'phase'] }];
    expect(moveValues({ phase: 'Build', revisions: [{ revision: '1' }, { revision: '2' }] }, into, before, after))
      .toEqual({ revisions: [{ revision: '1', phase: 'Build' }, { revision: '2' }] });
    expect(moveValues({ phase: 'Build' }, into, before, after)).toEqual({ revisions: [{ phase: 'Build' }] });
    expect(moveValues({ phase: '' }, into, before, after)).toEqual({});   // nothing to make an item for
    expect(moveValues({ revisions: [{ phase: 'A' }, { phase: 'B' }] }, [{ from: ['revisions', 'phase'], to: ['phase'] }], after, before))
      .toEqual({ phase: 'A', revisions: [{}, { phase: 'B' }] });
  });

  it('in blocks of one type', () => {
    const blocks = (fields: FieldDef[]): FieldDef => ({ uid: 'sections', displayName: 'Sections', type: 'blocks', blocks: [
      { uid: 'hero', displayName: 'Hero', type: 'group', fields }, { uid: 'quote', displayName: 'Quote', type: 'group', fields: [text('subtitle')] },
    ] });
    const before = [blocks([text('heading'), text('subtitle')])];
    const after = [blocks([text('heading'), group('more', [text('subtitle')])])];
    const values = { sections: [{ _block: 'hero', heading: 'H', subtitle: 'S' }, { _block: 'quote', subtitle: 'Q' }] };
    expect(moveValues(values, [{ from: ['sections', 'hero', 'subtitle'], to: ['sections', 'hero', 'more', 'subtitle'] }], before, after)).toEqual({
      sections: [{ _block: 'hero', heading: 'H', more: { subtitle: 'S' } }, { _block: 'quote', subtitle: 'Q' }],
    });
  });

  it('when a group moves too, whichever way round', () => {
    // Before: a group G (with y) and a field x at the top. After: G inside H, x inside G, y out at the top.
    const before = [group('g', [text('y'), text('z')]), text('x'), group('h', [text('k')])];
    const after = [text('y'), group('h', [text('k'), group('g', [text('z'), text('x')])])];
    const moves: FieldMove[] = [
      { from: ['x'], to: ['h', 'g', 'x'] },
      { from: ['g'], to: ['h', 'g'] },
      { from: ['g', 'y'], to: ['y'] },
    ];
    expect(checkMoves(moves, before, after)).toEqual([]);
    expect(moveValues({ g: { y: 'Y', z: 'Z' }, x: 'X', h: { k: 'K' } }, moves, before, after))
      .toEqual({ y: 'Y', h: { k: 'K', g: { z: 'Z', x: 'X' } } });
    // In the schema comparison, nothing is removed or added.
    expect(diffSchemas(withMovesMade(before, moves), after)).toEqual([]);
  });

  it('are checked: from a field, to one of the same kind, once each', () => {
    const before = [text('a'), text('b'), group('g', [text('c')])];
    const after = [group('g', [text('c'), text('a'), { uid: 'b', displayName: 'b', type: 'number' }])];
    expect(checkMoves([{ from: ['a'], to: ['g', 'a'] }], before, after)).toEqual([]);
    expect(checkMoves([
      { from: ['nope'], to: ['g', 'a'] },
      { from: ['a'], to: ['g', 'zz'] },
      { from: ['b'], to: ['g', 'b'] },
      { from: ['g', 'c'], to: ['g', 'a'] },
      { from: ['g', 'c'], to: ['g', 'c'] },
      { from: ['a'], to: ['g', 'c'] },
    ], before, after)).toEqual([
      "nope → g.a: there's no field nope to move",
      "a → g.zz: there's no field g.zz to move it to",
      'b → g.b: it would change type on the way',
      'g.c → g.c: g.c moves twice',
      'a → g.c: two fields would move to g.c',
    ]);
    // Onto a field that stays where it is: its values would be lost. (If it moves away too, that's fine.)
    expect(checkMoves([{ from: ['a'], to: ['g', 'c'] }], before, after)).toEqual(['a → g.c: g.c is already a field']);
    // Not into a global field's own fields: they're the global field's.
    const stored: FieldDef[] = [text('a'), { uid: 'addr', displayName: 'Address', type: 'global_field', globalFieldUid: 'address' }];
    const resolved: FieldDef[] = [text('a'), group('addr', [text('city')])];
    expect(checkMoves([{ from: ['addr', 'city'], to: ['a'] }], resolved, resolved, { before: stored, after: stored }))
      .toEqual(['addr.city → a: fields of a global field move with it, not on their own']);
  });

  it('inside a global field, at every place a content type uses it', () => {
    const ref = (uid: string): FieldDef => ({ uid, displayName: uid, type: 'global_field', globalFieldUid: 'address' });
    const ct: FieldDef[] = [
      ref('office'),
      group('branches', [ref('address'), text('name')], true),
      { uid: 'sections', displayName: 'Sections', type: 'blocks', blocks: [{ uid: 'map', displayName: 'Map', type: 'group', fields: [ref('where')] }] },
      { uid: 'other', displayName: 'Other', type: 'global_field', globalFieldUid: 'contact' },
    ];
    const uses = globalFieldUses(ct, 'address');
    expect(uses).toEqual([['office'], ['branches', 'address'], ['sections', 'map', 'where']]);

    // The global field: zip moves into a "postal" group.
    const before = { address: { title: 'Address', schema: [text('street'), text('zip'), group('postal', [text('box')])] }, contact: { title: 'C', schema: [text('x')] } };
    const after = { ...before, address: { title: 'Address', schema: [text('street'), group('postal', [text('box'), text('zip')])] } };
    const moves = movesAt(uses, [{ from: ['zip'], to: ['postal', 'zip'] }]);
    const values = {
      office: { street: 'Main', zip: '0150' },
      branches: [{ name: 'North', address: { zip: '9000' } }, { name: 'South', address: { street: 'S' } }],
      sections: [{ _block: 'map', where: { zip: '5000' } }],
    };
    expect(moveValues(values, moves, resolveSchema(ct, before), resolveSchema(ct, after))).toEqual({
      office: { street: 'Main', postal: { zip: '0150' } },
      branches: [{ name: 'North', address: { postal: { zip: '9000' } } }, { name: 'South', address: { street: 'S' } }],
      sections: [{ _block: 'map', where: { postal: { zip: '5000' } } }],
    });
  });

  it('show in the confirmation as moves, breaking only out of a list', () => {
    const before = [text('phase', 'Phase'), group('revisions', [text('note', 'Note')], true)];
    const after = [group('revisions', [text('note', 'Note'), text('phase', 'Phase')], true), text('note', 'Note')];
    expect(moveChanges([{ from: ['phase'], to: ['revisions', 'phase'] }], before, after)).toEqual([
      { path: 'revisions › Phase', message: 'Moved from Phase. Existing values move with it. Existing values go into the first item of revisions.', breaking: false },
    ]);
    expect(moveChanges([{ from: ['revisions', 'note'], to: ['note'] }], before, after)[0]).toMatchObject({ breaking: true });
  });
});