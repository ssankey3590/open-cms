import { describe, expect, it } from 'vitest';
import { pageOffset, pageRange } from './paging';

describe('pageOffset', () => {
  it('keeps a page that has rows', () => {
    expect(pageOffset(0, 25, 10)).toBe(0);
    expect(pageOffset(25, 25, 26)).toBe(25);
    expect(pageOffset(50, 25, 120)).toBe(50);
  });

  it('moves back to the last page with rows when the total shrinks below the page', () => {
    expect(pageOffset(25, 25, 25)).toBe(0);
    expect(pageOffset(100, 25, 60)).toBe(50);
    expect(pageOffset(96, 48, 60)).toBe(48);
  });

  it('goes to the first page when nothing is left', () => {
    expect(pageOffset(25, 25, 0)).toBe(0);
  });
});

describe('pageRange', () => {
  it('says which rows the page shows', () => {
    expect(pageRange(0, 25, 25)).toBe('1–25 of 25');
    expect(pageRange(25, 25, 30)).toBe('26–30 of 30');
  });
});
