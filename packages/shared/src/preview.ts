// Draft preview & live frontend preview (docs/design.md §5 "Frontend", §8):
// - Preview tokens (`gpt_…`) read live drafts through /v1/preview (REST & GraphQL).
// - Environment `baseUrl` + content type `urlPattern` resolve entry site/preview URLs.
// - The entry editor's Frontend view talks to the website iframe over `postMessage`
//   using the same `data-path` editing contract as the Document view.
import { valueAt } from './valuePaths';

export const PREVIEW_TOKEN_PREFIX = 'gpt_';

export const PREVIEW_URL_MAX_LENGTH = 500;

const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;
const VALID_PLACEHOLDER = /^(?:\$id|\$uid|\$locale|[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*)$/;

export function normalizeBaseUrl(raw: string): string {
  const s = raw.trim();
  let end = s.length;
  while (end > 0 && s.charCodeAt(end - 1) === 47) end--;
  return s.slice(0, end);
}

// Pure http(s) URL parser (packages/shared targets ES2023 without DOM globals).
const HTTP_URL = /^(https?):\/\/([^/?#\s]+)(\/[^?#\s]*)?(\?[^#\s]*)?(#\S*)?$/i;

export function baseUrlProblem(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > PREVIEW_URL_MAX_LENGTH) return `Site URL can be at most ${PREVIEW_URL_MAX_LENGTH} characters`;
  if (/\s/.test(trimmed)) return 'Enter a valid http:// or https:// URL';
  const match = trimmed.match(HTTP_URL);
  if (!match) {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return 'Site URL must use http:// or https://';
    return 'Enter a valid http:// or https:// URL';
  }
  const [, , host, , query, hash] = match;
  if (!host || host.includes('@') || !/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(host)) return 'Enter a valid http:// or https:// URL';
  if (query || hash) return 'Site URL must not include a query string or hash';
  return null;
}

export function originOf(baseUrl: string): string | null {
  const match = baseUrl.trim().match(HTTP_URL);
  if (!match) return null;
  const [, proto, host] = match;
  if (!proto || !host) return null;
  return `${proto.toLowerCase()}://${host.toLowerCase()}`;
}

export function urlPatternProblem(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > PREVIEW_URL_MAX_LENGTH) return `URL pattern can be at most ${PREVIEW_URL_MAX_LENGTH} characters`;
  if (!trimmed.startsWith('/')) return 'URL pattern must start with /';
  if (/\s/.test(trimmed)) return 'URL pattern cannot contain spaces';
  if (trimmed.includes('..')) return 'URL pattern cannot contain ".."';
  // Reject unbalanced braces outside {{...}}
  const stripped = trimmed.replace(PLACEHOLDER, '');
  if (stripped.includes('{') || stripped.includes('}')) return 'Use {{field}} placeholders in the URL pattern';
  for (const match of trimmed.matchAll(PLACEHOLDER)) {
    const token = match[1]?.trim() ?? '';
    if (!token || !VALID_PLACEHOLDER.test(token)) {
      return `Invalid placeholder "{{${match[1] ?? ''}}}" — use a field path like {{slug}} or {{$id}}, {{$uid}}, {{$locale}}`;
    }
  }
  return null;
}

export interface EntryUrlContext {
  id: string;
  uid: string;
  locale: string;
  fields: Record<string, unknown>;
}

// Resolves `baseUrl` + `urlPattern` for an entry. Returns null if any placeholder
// evaluates to an empty/missing value or if the inputs are invalid.
export function resolveEntryUrl(baseUrl: string | null | undefined, urlPattern: string | null | undefined, ctx: EntryUrlContext): string | null {
  if (!baseUrl || !urlPattern) return null;
  if (baseUrlProblem(baseUrl) || urlPatternProblem(urlPattern)) return null;
  let missing = false;
  const path = urlPattern.trim().replace(PLACEHOLDER, (_full, rawToken: string) => {
    const token = rawToken.trim();
    let val: unknown;
    if (token === '$id') val = ctx.id;
    else if (token === '$uid') val = ctx.uid;
    else if (token === '$locale') val = ctx.locale;
    else val = valueAt(ctx.fields, token);
    if (val === undefined || val === null || val === '') {
      missing = true;
      return '';
    }
    if (typeof val !== 'string' && typeof val !== 'number' && typeof val !== 'boolean') {
      missing = true;
      return '';
    }
    return encodeURIComponent(String(val));
  });
  if (missing) return null;
  return `${normalizeBaseUrl(baseUrl)}${path}`;
}

// Messages sent from the embedded website iframe to the OpenCMS Frontend view.
export type PreviewIncomingMessage =
  | { type: 'opencms:ready' }
  | { type: 'opencms:select'; path: string };

// Messages sent from the OpenCMS Frontend view to the embedded website iframe.
export type PreviewOutgoingMessage =
  | {
    type: 'opencms:update';
    entry: {
      id: string;
      contentType: string;
      title: string;
      version: number;
      locale: string;
      fields: Record<string, unknown>;
    };
  }
  | { type: 'opencms:highlight'; path: string | null };

export function isPreviewMessage(data: unknown): PreviewIncomingMessage | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const msg = data as Record<string, unknown>;
  if (msg.type === 'opencms:ready') return { type: 'opencms:ready' };
  if (msg.type === 'opencms:select' && typeof msg.path === 'string' && msg.path.trim().length > 0) {
    return { type: 'opencms:select', path: msg.path.trim() };
  }
  return null;
}
