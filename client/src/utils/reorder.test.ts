import { describe, expect, it } from 'vitest';
import { placeAfter } from './reorder';
import { dropAfter } from './useDragReorder';

const list = ['a', 'b', 'c', 'd'];

describe('placeAfter', () => {
  it('moves an item down or up to just after another', () => {
    expect(placeAfter(list, 0, 2)).toEqual({ list: ['b', 'c', 'a', 'd'], index: 2 });
    expect(placeAfter(list, 3, 0)).toEqual({ list: ['a', 'd', 'b', 'c'], index: 1 });
    expect(placeAfter(list, 1, 3)).toEqual({ list: ['a', 'c', 'd', 'b'], index: 3 });
  });

  it('moves an item to the start with -1', () => {
    expect(placeAfter(list, 2, -1)).toEqual({ list: ['c', 'a', 'b', 'd'], index: 0 });
  });

  it('leaves the list alone when the item is already there, or the indexes are out of range', () => {
    for (const [from, after] of [[2, 1], [2, 2], [0, -1], [0, 4], [5, 0], [1, -2]] as const) {
      expect(placeAfter(list, from, after)).toEqual({ list, index: from });
    }
    expect(placeAfter(list, 2, 1).list).toBe(list);
  });

  it('turns a drop on a row’s top or bottom half into the row to place after', () => {
    expect(dropAfter(2, 'before')).toBe(1);
    expect(dropAfter(2, 'after')).toBe(2);
    expect(dropAfter(0, 'before')).toBe(-1);
  });
});
