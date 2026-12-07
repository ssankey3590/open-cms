import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS } from './permissions';
import { TRASH_RETENTION_DAYS, canDeleteEntryForever, canRestoreEntry, trashPurgeDate } from './trash';

const perms = DEFAULT_ROLE_PERMISSIONS;

describe('the Trash', () => {
  it('keeps deleted entries for 30 days', () => {
    expect(TRASH_RETENTION_DAYS).toBe(30);
    expect(trashPurgeDate(new Date('2026-12-05T10:00:00Z')).toISOString()).toBe('2027-01-04T10:00:00.000Z');
    expect(trashPurgeDate('2026-12-05T10:00:00.000Z').toISOString()).toBe('2027-01-04T10:00:00.000Z');
  });

  it('lets whoever may delete an entry restore it', () => {
    expect(canRestoreEntry(perms.contributor, true)).toBe(true);
    expect(canRestoreEntry(perms.contributor, false)).toBe(false);
    expect(canRestoreEntry(perms.editor, false)).toBe(true);
    expect(canRestoreEntry(perms.subscriber, true)).toBe(false);
  });

  it('lets only those who may delete anyone\'s entries delete one forever', () => {
    expect(canDeleteEntryForever(perms.contributor)).toBe(false);
    expect(canDeleteEntryForever(perms.author)).toBe(false);
    expect(canDeleteEntryForever(perms.editor)).toBe(true);
    expect(canDeleteEntryForever(new Set(perms.owner))).toBe(true);
  });
});
