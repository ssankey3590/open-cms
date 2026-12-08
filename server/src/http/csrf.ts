import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import type { ObjectId } from 'mongodb';
import { CSRF_COOKIE, CSRF_HEADER, needsCsrfToken } from '@opencms/shared';
import { cookieOptions, jwtSecret } from '../services/authTokens';
import { HttpError } from './errors';

// Protection against cross-site request forgery (docs/design.md §2 "Signing in"). Browsers
// send the sign-in cookie with every request to OpenCMS, including those a page on another
// site makes them send. So a request signed in with the cookie that changes something must
// also carry the session's CSRF token in X-CSRF-Token. The app's pages read it from the
// csrf_token cookie, which, unlike the sign-in cookie, scripts can read, but only scripts of
// OpenCMS's own origin; a page elsewhere can't, and can't send the header without a CORS
// preflight the API never allows. The token is an HMAC of the session id, so it can't be
// guessed, ends with the session and needs no storage; the cookie must hold this session's
// token too, so a cookie planted from a sibling subdomain doesn't help. Personal access
// tokens aren't sent by browsers on their own, so requests using one need no CSRF token.

export function csrfToken(sessionId: ObjectId | string): string {
  return createHmac('sha256', jwtSecret()).update(`csrf:${String(sessionId)}`).digest('base64url');
}

// Like the sign-in cookie (same lifetime, SameSite and Secure), but readable by the app's pages.
export function setCsrfCookie(res: Response, sessionId: ObjectId | string) {
  res.cookie(CSRF_COOKIE, csrfToken(sessionId), { ...cookieOptions(), httpOnly: false });
}

// For a request signed in with the cookie of this session: refused (403 csrf_failed) if it
// changes something without the session's token in both the header and the cookie.
export function checkCsrfToken(req: Request, sessionId: ObjectId | string) {
  if (!needsCsrfToken(req.method)) return;
  const expected = csrfToken(sessionId);
  // CSRF_COOKIE, spelled out: CodeQL's missing-CSRF check only recognizes a named property.
  const cookie: unknown = req.cookies?.csrf_token;
  if (!tokensEqual(cookie, expected) || !tokensEqual(req.get(CSRF_HEADER), expected)) {
    throw new HttpError(403, "Reload the page and try again: the request didn't carry your sign-in's security token.", { code: 'csrf_failed' });
  }
}

function tokensEqual(sent: unknown, expected: string): boolean {
  if (typeof sent !== 'string') return false;
  const a = Buffer.from(sent);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
