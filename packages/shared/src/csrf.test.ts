import { describe, expect, it } from 'vitest';
import { csrfTokenIn, needsCsrfToken } from './csrf';

describe('needsCsrfToken', () => {
  it('is needed by requests that change something, not by reading', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'post']) expect(needsCsrfToken(method)).toBe(true);
    for (const method of ['GET', 'HEAD', 'OPTIONS', 'get']) expect(needsCsrfToken(method)).toBe(false);
  });
});

describe('csrfTokenIn', () => {
  it('finds the token among the cookies a page can read', () => {
    expect(csrfTokenIn('theme=dark; csrf_token=abc-_123; other=1')).toBe('abc-_123');
    expect(csrfTokenIn('csrf_token=abc')).toBe('abc');
  });

  it('reads Set-Cookie lines too', () => {
    expect(csrfTokenIn('csrf_token=abc; Max-Age=604800; Path=/; SameSite=Lax')).toBe('abc');
  });

  it('finds nothing without the cookie, with an empty one or one whose name only ends the same', () => {
    expect(csrfTokenIn('')).toBeUndefined();
    expect(csrfTokenIn('token=xyz')).toBeUndefined();
    expect(csrfTokenIn('csrf_token=')).toBeUndefined();
    expect(csrfTokenIn('my_csrf_token=abc')).toBeUndefined();
  });
});
