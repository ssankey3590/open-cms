// Data retention (docs/design.md §10 "Data retention"): how long the daily clean-up keeps
// each kind of record. A period is whole days; null keeps that kind forever. The server
// stores an org admin's changes in org_settings; the settings page shows these rules too.

export const RETENTION_KINDS = ['jobs', 'webhookDeliveries', 'scheduledActions', 'exports', 'auditLog', 'entryHistory', 'notifications'] as const;
export type RetentionKind = (typeof RETENTION_KINDS)[number];
export type RetentionSettings = Record<RetentionKind, number | null>;

// Operational records go after a while; what people may need later stays until an admin
// decides otherwise.
export const RETENTION_DEFAULTS: RetentionSettings = {
  jobs: 7,
  webhookDeliveries: 30,
  scheduledActions: 90,
  exports: null,
  auditLog: null,
  entryHistory: null,
  notifications: 90,
};

export const RETENTION_LABELS: Record<RetentionKind, string> = {
  jobs: 'Finished jobs',
  webhookDeliveries: 'Webhook deliveries',
  scheduledActions: 'Finished scheduled actions',
  exports: 'Exports',
  auditLog: 'Audit log',
  entryHistory: 'Entry history',
  notifications: 'Notifications',
};

export const RETENTION_DESCRIPTIONS: Record<RetentionKind, string> = {
  jobs: 'Background work that has finished: exports made, webhooks sent, Trash purges.',
  webhookDeliveries: 'Each call to a webhook, with its answer, as listed under the webhook.',
  scheduledActions: 'Scheduled publishing that was done, failed or cancelled.',
  exports: 'Exported files. Once removed, the export shows as expired and the entry can be exported again.',
  auditLog: 'Every project\u2019s record of who did what.',
  entryHistory: 'Earlier versions of entries. Each entry always keeps its latest 20.',
  notifications: 'What the bell in the top bar lists, read or not.',
};

export const RETENTION_LIMITS = { minDays: 1, maxDays: 3650 } as const;

// However old they are, the clean-up never takes an entry's latest versions.
export const HISTORY_KEPT_VERSIONS = 20;

const isKind = (k: string): k is RetentionKind => (RETENTION_KINDS as readonly string[]).includes(k);

// What's wrong with (some of) the settings, or null. Kinds left out keep their period.
export function retentionProblem(settings: unknown): string | null {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return 'Give the settings as an object';
  for (const [key, days] of Object.entries(settings)) {
    if (!isKind(key)) return `Unknown setting "${key}"`;
    if (days === null) continue;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < RETENTION_LIMITS.minDays || days > RETENTION_LIMITS.maxDays) {
      return `${RETENTION_LABELS[key]}: give a whole number of days from ${RETENTION_LIMITS.minDays} to ${RETENTION_LIMITS.maxDays}, or keep forever`;
    }
  }
  return null;
}

// Records older than this go; null: none do.
export function retentionCutoff(days: number | null, now: Date = new Date()): Date | null {
  return days === null ? null : new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}
