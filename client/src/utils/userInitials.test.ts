import { describe, expect, it } from 'vitest';
import { userInitials } from './userInitials';

describe('userInitials', () => {
  it('takes the first and last initial of a multi-word name', () => {
    expect(userInitials('Ada Lovelace')).toBe('AL');
    expect(userInitials('Grace Brewster Murray Hopper')).toBe('GH');
  });

  it('takes up to two letters of a single-word name', () => {
    expect(userInitials('Admin')).toBe('AD');
    expect(userInitials('A')).toBe('A');
  });

  it('falls back to email or question mark when name is empty', () => {
    expect(userInitials('   ', 'editor@opencms.dev')).toBe('ED');
    expect(userInitials(undefined, undefined)).toBe('?');
  });
});
