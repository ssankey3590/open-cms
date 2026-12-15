// The builders' leave check: following a link out of a page with unsaved changes asks
// first (useLeaveGuard runs it for in-app links; closing the tab asks through the browser).

export const LEAVE_UNSAVED_QUESTION = 'You have unsaved changes. Leave this page and lose them?';

export interface LeaveGuard {
  unsaved: boolean;
  // Set once leaving needs no question (what the page edits was just deleted).
  allowed: boolean;
}

// Only leaving the page loses the changes; a new query on the same page keeps it mounted.
export function blocksLeaving(guard: LeaveGuard, from: { pathname: string }, to: { pathname: string }): boolean {
  return guard.unsaved && !guard.allowed && from.pathname !== to.pathname;
}
