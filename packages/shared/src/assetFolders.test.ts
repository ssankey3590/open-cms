import { describe, expect, it } from 'vitest';
import {
  ASSET_FOLDER_LIMITS,
  FOLDER_MAX_DEPTH,
  folderDepth,
  folderDescendants,
  folderNameKey,
  folderNameProblem,
  folderPath,
  orderFoldersTree,
  type FolderNode,
} from './assetFolders';

describe('folderNameProblem', () => {
  it('accepts ordinary names', () => {
    expect(folderNameProblem('Logos')).toBeNull();
    expect(folderNameProblem('  Press photos 2026 ')).toBeNull();
    expect(folderNameProblem('x'.repeat(ASSET_FOLDER_LIMITS.maxName))).toBeNull();
  });

  it('refuses empty, long and path-like names', () => {
    expect(folderNameProblem('   ')).toBe('Give the folder a name');
    expect(folderNameProblem('x'.repeat(ASSET_FOLDER_LIMITS.maxName + 1))).toMatch(/at most 100/);
    expect(folderNameProblem('a/b')).toMatch(/can’t contain/);
    expect(folderNameProblem('a\\b')).toMatch(/can’t contain/);
    expect(folderNameProblem('a\u0007b')).toMatch(/control characters/);
  });
});

describe('folderNameKey', () => {
  it('ignores case, surrounding space and Unicode form', () => {
    expect(folderNameKey(' Logos ')).toBe(folderNameKey('LOGOS'));
    expect(folderNameKey('Cafe\u0301')).toBe(folderNameKey('Café'));
  });
});

describe('nested folder tree helpers', () => {
  const tree: FolderNode[] = [
    { id: 'brand', name: 'Brand', parentId: null },
    { id: 'logos', name: 'Logos', parentId: 'brand' },
    { id: 'dark', name: 'Dark', parentId: 'logos' },
    { id: 'photos', name: 'Photos', parentId: null },
  ];

  it('computes folderPath, folderDepth, and folderDescendants safely', () => {
    expect(FOLDER_MAX_DEPTH).toBe(5);
    expect(folderPath('dark', tree).map(f => f.name)).toEqual(['Brand', 'Logos', 'Dark']);
    expect(folderDepth('dark', tree)).toBe(3);
    expect([...folderDescendants('brand', tree)].sort()).toEqual(['dark', 'logos']);
    expect([...folderDescendants('dark', tree)]).toEqual([]);
  });

  it('handles cycles without infinite loops', () => {
    const cyclic: FolderNode[] = [
      { id: 'a', name: 'A', parentId: 'b' },
      { id: 'b', name: 'B', parentId: 'a' },
    ];
    expect(folderPath('a', cyclic).length).toBeLessThanOrEqual(2);
    expect(folderDescendants('a', cyclic).has('b')).toBe(true);
  });

  it('orders nested folders deterministically with depth and full path', () => {
    const ordered = orderFoldersTree(tree);
    expect(ordered.map(f => ({ name: f.name, depth: f.depth, path: f.path }))).toEqual([
      { name: 'Brand', depth: 0, path: 'Brand' },
      { name: 'Logos', depth: 1, path: 'Brand / Logos' },
      { name: 'Dark', depth: 2, path: 'Brand / Logos / Dark' },
      { name: 'Photos', depth: 0, path: 'Photos' },
    ]);
  });
});
