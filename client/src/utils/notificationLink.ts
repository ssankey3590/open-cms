import type { AppNotification } from '../types/api';

// Where clicking a notification goes: its entry, the entries list for a bulk action's, or
// the project or team someone was added to. A mention opens the entry's comments, and a
// failed release its release in the Releases view.
export function notificationLink(n: AppNotification): string {
  if (n.type === 'release_failed' && n.projectId) {
    return `/projects/${n.projectId}?tab=entries&view=releases${n.releaseId ? `&release=${n.releaseId}` : ''}`;
  }
  if (n.entryId && n.projectId) return `/projects/${n.projectId}/entries/${n.entryId}${n.type === 'mentioned' ? '?comments=open' : ''}`;
  if (n.entryIds.length && n.projectId) return `/projects/${n.projectId}?tab=entries`;
  if (n.projectId) return `/projects/${n.projectId}`;
  if (n.teamId) return `/teams/${n.teamId}`;
  return '/';
}
