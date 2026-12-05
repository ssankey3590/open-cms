// Scheduled publishing (docs/design.md §8, "Scheduled publishing"): publishing or
// unpublishing an entry at a time chosen in advance. The server enforces these rules; the
// entry editor and the Scheduled list use the same functions to decide what to show.
import type { Permission } from './permissions';
import { canPublishEntry, canUnpublishEntry } from './workflow';

export const SCHEDULE_ACTIONS = ['publish', 'unpublish'] as const;
export type ScheduleAction = (typeof SCHEDULE_ACTIONS)[number];

export const SCHEDULED_STATUSES = ['scheduled', 'done', 'failed', 'cancelled'] as const;
export type ScheduledStatus = (typeof SCHEDULED_STATUSES)[number];

// How far ahead an action can be scheduled.
export const SCHEDULE_MAX_DAYS = 365;

type Perms = ReadonlySet<Permission> | readonly Permission[];
const has = (perms: Perms, p: Permission) => ('has' in perms ? perms.has(p) : perms.includes(p));

// Null when `at` is a time an action can be scheduled for.
export function scheduleTimeProblem(at: Date, now: Date = new Date()): string | null {
  const t = at.getTime();
  if (Number.isNaN(t)) return 'That isn’t a valid time';
  if (t <= now.getTime()) return 'Pick a time in the future';
  if (t > now.getTime() + SCHEDULE_MAX_DAYS * 24 * 60 * 60 * 1000) return 'Pick a time within a year';
  return null;
}

// The same rights as doing it now (isOwn: the caller created the entry).
export function canScheduleAction(perms: Perms, action: ScheduleAction, isOwn: boolean): boolean {
  return action === 'publish' ? canPublishEntry(perms, isOwn) : canUnpublishEntry(perms, isOwn);
}

// The person who scheduled it, or anyone who may do that to any entry.
export function canCancelScheduled(perms: Perms, action: ScheduleAction, scheduledByYou: boolean): boolean {
  return scheduledByYou || has(perms, action === 'publish' ? 'entries.publish.any' : 'entries.unpublish.any');
}
