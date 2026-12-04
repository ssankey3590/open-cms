import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS } from './permissions';
import { allowedTransitions, canDeleteEntry, canEditEntry, canPublishEntry, canUnpublishEntry, stageAfterEdit } from './workflow';

const perms = DEFAULT_ROLE_PERMISSIONS;
const targets = (...args: Parameters<typeof allowedTransitions>) => allowedTransitions(...args).map(t => t.to);

describe('entry ownership', () => {
  it('lets contributors edit and delete only their own entries', () => {
    expect(canEditEntry(perms.contributor, true)).toBe(true);
    expect(canEditEntry(perms.contributor, false)).toBe(false);
    expect(canDeleteEntry(perms.contributor, false)).toBe(false);
  });

  it('lets editors edit and delete anyone\'s entries', () => {
    expect(canEditEntry(perms.editor, false)).toBe(true);
    expect(canDeleteEntry(perms.editor, false)).toBe(true);
  });

  it('lets authors publish their own entries, and publishers anyone\'s', () => {
    expect(canPublishEntry(perms.contributor, true)).toBe(false);
    expect(canPublishEntry(perms.author, true)).toBe(true);
    expect(canPublishEntry(perms.author, false)).toBe(false);
    expect(canUnpublishEntry(perms.editor, true)).toBe(false);
    expect(canPublishEntry(perms.publisher, false)).toBe(true);
    expect(canUnpublishEntry(perms.publisher, false)).toBe(true);
  });

  it('gives subscribers read access only', () => {
    expect(canEditEntry(perms.subscriber, true)).toBe(false);
    expect(targets('draft', perms.subscriber, true)).toEqual([]);
  });
});

describe('workflow', () => {
  it('lets an author submit their own draft, but not someone else\'s', () => {
    expect(targets('draft', perms.contributor, true)).toEqual(['in_review']);
    expect(targets('draft', perms.contributor, false)).toEqual([]);
  });

  it('lets an author withdraw their entry from review, but not approve it', () => {
    expect(targets('in_review', perms.contributor, true)).toEqual(['draft']);
  });

  it('lets an editor approve, return to draft and reopen', () => {
    expect(targets('in_review', perms.editor, false)).toEqual(['approved', 'draft']);
    expect(targets('approved', perms.editor, false)).toEqual(['draft']);
  });

  it('accepts a Set of permissions', () => {
    expect(targets('in_review', new Set(perms.editor), false)).toEqual(['approved', 'draft']);
  });

  it('returns an approved entry to draft when it is edited', () => {
    expect(stageAfterEdit('approved')).toBe('draft');
    expect(stageAfterEdit('in_review')).toBe('in_review');
  });
});
