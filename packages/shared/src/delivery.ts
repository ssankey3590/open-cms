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
  'asset.uploaded',
  'asset.updated',
  'asset.deleted',
  'release.released',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export const WEBHOOK_EVENT_LABELS: Record<WebhookEvent, string> = {
  'entry.published': 'An entry is published',
  'entry.unpublished': 'An entry is unpublished (also when it goes to the Trash)',
  'entry.deleted': 'An entry is deleted for good (from the Trash)',
  'entry.workflow_changed': 'An entry changes workflow stage',
  'export.completed': 'A PDF / Word export finishes',
  'asset.uploaded': 'An asset is uploaded',
  'asset.updated': 'An asset is updated or replaced',
  'asset.deleted': 'An asset is deleted',
  'release.released': 'A content release goes out',
};

export const WEBHOOK_HEADER_LIMITS = {
  maxHeaders: 20,
  maxNameLength: 100,
  maxValueLength: 2000,
} as const;

// Hop-by-hop, transport, and OpenCMS signature headers that custom headers cannot override.
export const RESERVED_WEBHOOK_HEADERS = new Set<string>([
  'host',
  'content-length',
  'content-type',
  'user-agent',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'x-opencms-event',
  'x-opencms-delivery',
  'x-opencms-signature',
]);

export const WEBHOOK_HEADER_MASK = '••••••••';

const SENSITIVE_HEADER_PARTS = ['authorization', 'token', 'secret', 'key', 'password', 'cookie', 'credential'] as const;

export function isSensitiveWebhookHeader(name: string): boolean {
  const lower = name.toLowerCase();
  return SENSITIVE_HEADER_PARTS.some(part => lower.includes(part));
}

export function maskWebhookHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    out[name] = isSensitiveWebhookHeader(name) ? WEBHOOK_HEADER_MASK : value;
  }
  return out;
}

// RFC 7230 token characters (tchar) for HTTP header field names.
function isHeaderTokenChar(code: number): boolean {
  if ((code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) return true;
  return "!#$%&'*+-.^_`|~".includes(String.fromCharCode(code));
}

function isValidHeaderName(name: string): boolean {
  if (!name.length) return false;
  for (let i = 0; i < name.length; i++) {
    if (!isHeaderTokenChar(name.charCodeAt(i))) return false;
  }
  return true;
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if ((code < 0x20 && code !== 0x09) || code === 0x7f) return true;
  }
  return false;
}

// Validates custom HTTP headers for webhooks (linear-time, no unsafe regexes).
export function webhookHeadersProblem(headers: Record<string, string>): string | null {
  const entries = Object.entries(headers);
  if (entries.length > WEBHOOK_HEADER_LIMITS.maxHeaders) {
    return `At most ${WEBHOOK_HEADER_LIMITS.maxHeaders} custom headers are allowed`;
  }
  const seen = new Set<string>();
  for (const [name, value] of entries) {
    if (name.length > WEBHOOK_HEADER_LIMITS.maxNameLength) {
      return `Header names can be at most ${WEBHOOK_HEADER_LIMITS.maxNameLength} characters`;
    }
    if (!isValidHeaderName(name)) {
      return `Invalid header name "${name}"`;
    }
    const lower = name.toLowerCase();
    if (RESERVED_WEBHOOK_HEADERS.has(lower)) {
      return `The header "${name}" is reserved`;
    }
    if (seen.has(lower)) {
      return `Duplicate header "${name}"`;
    }
    seen.add(lower);
    if (typeof value !== 'string') {
      return `Header "${name}" must have a text value`;
    }
    if (value.length > WEBHOOK_HEADER_LIMITS.maxValueLength) {
      return `Header values can be at most ${WEBHOOK_HEADER_LIMITS.maxValueLength} characters`;
    }
    if (hasControlChar(value)) {
      return `Header "${name}" cannot contain line breaks or control characters`;
    }
  }
  return null;
}

// Delivery tokens look like `gdt_<43 base64url characters>`; the first characters are
// shown in the UI so people can tell tokens apart.
export const DELIVERY_TOKEN_PREFIX = 'gdt_';
export const TOKEN_DISPLAY_LENGTH = 12;
