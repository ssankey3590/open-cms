// Release status chips and labels, shared by the Releases view, its details and the
// Add to release dialog.
export const RELEASE_STATUS_LABELS = { open: 'Open', scheduled: 'Scheduled', released: 'Released' } as const;

export const RELEASE_STATUS_COLORS: Record<'open' | 'scheduled' | 'released', 'default' | 'info' | 'success'> = {
  open: 'default',
  scheduled: 'info',
  released: 'success',
};
