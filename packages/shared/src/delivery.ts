// Headless delivery (docs/design.md §8): environments, delivery tokens and webhook
// events, shared by the server and the admin UI.

// Environment uids appear in delivery URLs and token names.
export const ENVIRONMENT_UID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

export const DEFAULT_ENVIRONMENTS = [
  { uid: 'development', name: 'Development' },
  { uid: 'staging', name: 'Staging' },
  { uid: 'production', name: 'Production' },
] as const;

export const WEBHOOK_EVENTS = [
  'entry.published',
  'entry.unpublished',
  'entry.deleted',
  'entry.workflow_changed',
  'export.completed',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export const WEBHOOK_EVENT_LABELS: Record<WebhookEvent, string> = {
  'entry.published': 'An entry is published',
  'entry.unpublished': 'An entry is unpublished (also when it goes to the Trash)',
  'entry.deleted': 'An entry is deleted for good (from the Trash)',
  'entry.workflow_changed': 'An entry changes workflow stage',
  'export.completed': 'A PDF / Word export finishes',
};

// Delivery tokens look like `gdt_<43 base64url characters>`; the first characters are
// shown in the UI so people can tell tokens apart.
export const DELIVERY_TOKEN_PREFIX = 'gdt_';
export const TOKEN_DISPLAY_LENGTH = 12;
