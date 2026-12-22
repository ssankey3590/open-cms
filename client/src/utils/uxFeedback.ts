// UX presentation helpers grounded in Interaction Design Foundation (IDF) principles:
// scannable visual representations paired with plain-language labels, accessible skip links,
// and touch-friendly target minimums.
import type { SaveStatus } from './autosaver';

export const SKIP_LINK_TARGET_ID = 'main-content';
export const MIN_TOUCH_TARGET_PX = 34;

export interface StatusPresentation {
  label: string;
  tone: 'success' | 'warning' | 'info' | 'error';
  icon: 'check' | 'pending' | 'spinner' | 'error';
}

const SAVE_STATUS_MAP: Record<SaveStatus, StatusPresentation> = {
  saved: { label: 'All changes saved', tone: 'success', icon: 'check' },
  pending: { label: 'Unsaved changes', tone: 'warning', icon: 'pending' },
  saving: { label: 'Saving…', tone: 'info', icon: 'spinner' },
  invalid: { label: 'Not saved: fix the highlighted fields', tone: 'error', icon: 'error' },
  error: { label: 'Couldn’t save', tone: 'error', icon: 'error' },
  conflict: { label: 'Not saved', tone: 'warning', icon: 'error' },
};

export function saveStatusPresentation(status: SaveStatus): StatusPresentation {
  return SAVE_STATUS_MAP[status];
}
