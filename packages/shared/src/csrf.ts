// Protection against cross-site request forgery (server/src/http/csrf.ts, docs/design.md §2
// "Signing in"): a request signed in with the cookie that changes something repeats the
// csrf_token cookie in the X-CSRF-Token header. The app's pages can read that cookie; pages
// of other sites can't, so they can't make the browser send it.

export const CSRF_COOKIE = 'csrf_token';
export const CSRF_HEADER = 'X-CSRF-Token';

const READING_METHODS = ['GET', 'HEAD', 'OPTIONS'];

// Reading never needs the token; everything else does.
export function needsCsrfToken(method: string): boolean {
  return !READING_METHODS.includes(method.toUpperCase());
}

// The token among cookies (document.cookie, a Cookie or Set-Cookie header), if there is one.
export function csrfTokenIn(cookies: string): string | undefined {
  for (const part of cookies.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === CSRF_COOKIE) return part.slice(eq + 1).trim() || undefined;
  }
  return undefined;
}
