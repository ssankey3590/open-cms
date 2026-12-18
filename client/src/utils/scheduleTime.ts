// The Publish dialog's "Later" picker (an <input type="datetime-local">) works in this
// computer's time zone; the API takes and returns moments (UTC ISO strings).

const pad = (n: number) => String(n).padStart(2, '0');

// "2026-12-05T09:07", local time, to the minute.
export function toLocalInput(at: Date): string {
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

// The moment a picked local time means, or null when it isn't one.
export function fromLocalInput(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!m) return null;
  const [, y, mo, d, h, mi, s = 0] = m.map(v => (v === undefined ? 0 : Number(v))) as [number, number, number, number, number, number, number];
  const at = new Date(y, mo - 1, d, h, mi, s);
  return Number.isNaN(at.getTime()) ? null : at;
}

// Canonical UTC ISO string ("2026-12-05T15:07:00Z") ↔ <input type="datetime-local"> value.
export function isoToLocalInput(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : toLocalInput(d);
}

export function localInputToIso(local: string): string {
  if (!local) return '';
  const d = fromLocalInput(local);
  return d ? d.toISOString().replace(/\.\d{3}Z$/, 'Z') : '';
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
