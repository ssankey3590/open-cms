// Thin wrapper over fetch for the JSON API: same-origin cookies, JSON bodies,
// and non-2xx responses thrown as ApiError with the server's error message.
import { CSRF_HEADER, csrfTokenIn, needsCsrfToken } from '@opencms/shared';

// A request that changes something carries the sign-in's CSRF token, from the cookie the
// server sets for the app's pages (server/src/http/csrf.ts).
function csrfHeaders(method: string): Record<string, string> {
  const token = needsCsrfToken(method) ? csrfTokenIn(document.cookie) : undefined;
  return token ? { [CSRF_HEADER]: token } : {};
}

export class ApiError extends Error {
  status: number;
  details: unknown;   // structured extra info, e.g. { code: 'breaking_changes', changes }

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

// The `code` of a structured error, if any.
export function errorCode(err: unknown): string | undefined {
  const d = err instanceof ApiError ? err.details : undefined;
  return d && typeof d === 'object' && 'code' in d ? String(d.code) : undefined;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

// `keepalive`: the request outlives the page (a tab being closed says so on its way out).
export async function api<T = unknown>(path: string, method: Method = 'GET', body?: unknown, opts: { keepalive?: boolean } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'include',
    ...(opts.keepalive && { keepalive: true }),
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...csrfHeaders(method) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (res.status === 204) return undefined as T;

  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`, data?.details);
  return data as T;
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong';
}

// Uploads a file as the raw request body (the assets API takes files that way).
export async function uploadFile<T = unknown>(path: string, file: File, method: 'POST' | 'PUT' = 'POST'): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'include',
    headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name), ...csrfHeaders(method) },
    body: file,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Upload failed (${res.status})`, data?.details);
  return data as T;
}

export const formatBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

// POSTs a JSON body to an endpoint that answers with a file: its bytes and the name the
// server gave it (Content-Disposition), or `fallback`.
export async function apiFile(path: string, body: unknown, fallback: string): Promise<{ data: Blob; filename: string }> {
  const res = await fetch(`/api${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...csrfHeaders('POST') },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`, data?.details);
  }
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get('Content-Disposition') ?? '')?.[1];
  let filename = fallback;
  try {
    if (encoded) filename = decodeURIComponent(encoded);
  } catch { /* keep the fallback */ }
  return { data: await res.blob(), filename };
}
