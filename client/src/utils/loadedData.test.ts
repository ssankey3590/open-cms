import { describe, expect, it } from 'vitest';
import { shownData } from './loadedData';

const a = { path: '/entries/a', data: { title: 'A' } };

describe('shownData', () => {
  it('shows what was loaded for the address shown, also while it reloads', () => {
    expect(shownData(a, '/entries/a', { onlyThisPath: true })).toEqual({ title: 'A' });
  });

  it("never shows another address's data when asked for this path only", () => {
    expect(shownData(a, '/entries/b', { onlyThisPath: true })).toBeNull();
  });

  it("keeps the previous address's data by default (lists keep their rows while a filter loads)", () => {
    expect(shownData(a, '/entries/b')).toEqual({ title: 'A' });
  });

  it('shows nothing before anything loads', () => {
    expect(shownData({ path: null, data: null }, '/entries/a', { onlyThisPath: true })).toBeNull();
  });
});
