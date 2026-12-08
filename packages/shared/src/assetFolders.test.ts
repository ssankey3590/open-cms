import { describe, expect, it } from 'vitest';
import { ASSET_FOLDER_LIMITS, folderNameKey, folderNameProblem } from './assetFolders';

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
