// The Publish dialog's "Later" picker (an <input type="datetime-local">) works in this
// computer's time zone; the API takes and returns moments (UTC ISO strings).

const pad = (n: number) => String(n).padStart(2, '0');

// "2026-12-05T09:07", local time, to the minute.
export function toLocalInput(at: Date): string {
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

// The moment a picked local time means, or null when it isn't one.
export function fromLocalInput(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number) as [number, number, number, number, number, number];
  const at = new Date(y, mo - 1, d, h, mi);
  return Number.isNaN(at.getTime()) ? null : at;
}

// "Dec 24, 2026, 9:00 AM", in this computer's time zone.
export function formatWhen(at: string | Date): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

// The time zone the picker works in ("America/Chicago").
export const localTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

// "Publish to production", "Unpublish from staging".
export const scheduledActionLabel = (action: 'publish' | 'unpublish', environment: string) =>
  action === 'publish' ? `Publish to ${environment}` : `Unpublish from ${environment}`;

export const SCHEDULED_STATUS_LABELS = { scheduled: 'Scheduled', done: 'Done', failed: 'Failed', cancelled: 'Cancelled' } as const;
