import jwt from 'jsonwebtoken';
import type { CookieOptions } from 'express';
import type { ObjectId } from 'mongodb';
import { SESSION_TTL_MS } from './sessions';

export const TOKEN_COOKIE = 'token';

// Also keys the CSRF tokens (http/csrf.ts).
export function jwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not set');
  return secret;
}

// The token only identifies the user and their session (services/sessions.ts). Roles and
// permissions are looked up per request, because org admins and project owners can change
// them at any time, and the session is checked per request so it can be ended.
export function signToken(userId: ObjectId, sessionId: ObjectId): string {
  return jwt.sign({ sid: sessionId.toHexString() }, jwtSecret(), { subject: userId.toHexString(), expiresIn: SESSION_TTL_MS / 1000 });
}

// The user and session ids, or null for a missing, expired or tampered token. Tokens from
// before sessions name none, so they're refused too: everyone signs in again once.
export function verifyToken(token: string): { userId: string; sessionId: string } | null {
  try {
    const payload = jwt.verify(token, jwtSecret());
    if (typeof payload !== 'object' || typeof payload.sub !== 'string' || typeof payload.sid !== 'string') return null;
    return { userId: payload.sub, sessionId: payload.sid };
  } catch {
    return null;
  }
}

// Secure cookies require HTTPS; set COOKIE_SECURE=false for a plain-HTTP deployment. HSTS
// follows the same setting (http/securityHeaders.ts).
export function secureCookies(): boolean {
  return process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : process.env.NODE_ENV === 'production';
}

export function cookieOptions(): CookieOptions {
  const isProd = process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: secureCookies(),
    sameSite: isProd ? 'strict' : 'lax',
    maxAge: SESSION_TTL_MS,
  };
}
