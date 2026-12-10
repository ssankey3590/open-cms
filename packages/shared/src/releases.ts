// Content releases (docs/design.md §8, "Content releases"): a named set of entries published
// or unpublished together to one environment, now or at a set time. A release goes all at
// once: every entry is checked first, and if any can't go, nothing goes. The server enforces
// these rules; the Releases view and the Claude tools use the same functions to decide what
// to show and say.
import type { Permission } from './permissions';

export const RELEASE_ACTIONS = ['publish', 'unpublish'] as const;
export type ReleaseAction = (typeof RELEASE_ACTIONS)[number];

// open: being put together; scheduled: goes out at `at`; released: has gone out (read only).
export const RELEASE_STATUSES = ['open', 'scheduled', 'released'] as const;
export type ReleaseStatus = (typeof RELEASE_STATUSES)[number];

// An item's entry as it is now: fine, in the Trash, or deleted for good.
export type ReleaseItemState = 'ok' | 'trashed' | 'missing';

export const RELEASE_LIMITS = { maxItems: 100, nameMax: 100, descriptionMax: 500 } as const;

// Why an entry stopped the release (the last attempt's, kept on the release).
export interface ReleaseProblem {
  id: string;
  title: string;
  code: string;
  message: string;
}

type Perms = ReadonlySet<Permission> | readonly Permission[];
const has = (perms: Perms, p: Permission) => ('has' in perms ? perms.has(p) : perms.includes(p));

export function releaseNameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Give the release a name';
  if (trimmed.length > RELEASE_LIMITS.nameMax) return `Keep the name to ${RELEASE_LIMITS.nameMax} characters`;
  return null;
}

// Renaming, adding and removing entries, scheduling, deleting: until it has gone out.
export function canEditRelease(perms: Perms, status: ReleaseStatus): boolean {
  return has(perms, 'releases.manage') && status !== 'released';
}

// Sending it out also needs the rights for each entry, checked when it runs.
export function canRunRelease(perms: Perms, status: ReleaseStatus, itemCount: number): boolean {
  return canEditRelease(perms, status) && itemCount > 0;
}

// "2 to publish, 1 to unpublish"
export function releaseItemsSummary(items: readonly { action: ReleaseAction }[]): string {
  if (!items.length) return 'No entries yet';
  const publish = items.filter(i => i.action === 'publish').length;
  const unpublish = items.length - publish;
  return [publish && `${publish} to publish`, unpublish && `${unpublish} to unpublish`].filter(Boolean).join(', ');
}

export function releaseProblemsSummary(count: number): string {
  return `Nothing was released: ${count === 1 ? '1 entry needs' : `${count} entries need`} attention`;
}
