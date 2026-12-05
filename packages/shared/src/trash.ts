// The Trash (docs/design.md §4, "The Trash"): deleting an entry moves it here, and it's
// deleted for good TRASH_RETENTION_DAYS later unless restored first. The server enforces
// these rules; the Trash view uses the same functions to decide which buttons to show.
import type { Permission } from './permissions';
import { canDeleteEntry } from './workflow';

export const TRASH_RETENTION_DAYS = 30;

type Perms = ReadonlySet<Permission> | readonly Permission[];
const has = (perms: Perms, p: Permission) => ('has' in perms ? perms.has(p) : perms.includes(p));

// When an entry deleted at `deletedAt` leaves the Trash for good.
export function trashPurgeDate(deletedAt: Date | string): Date {
  return new Date(new Date(deletedAt).getTime() + TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

// Whoever may delete an entry (own or any) may bring it back.
export function canRestoreEntry(perms: Perms, isOwn: boolean): boolean {
  return canDeleteEntry(perms, isOwn);
}

// Deleting forever (and emptying the Trash) can't be undone, so it needs the right to
// delete anyone's entries, even for your own.
export function canDeleteEntryForever(perms: Perms): boolean {
  return has(perms, 'entries.delete.any');
}
