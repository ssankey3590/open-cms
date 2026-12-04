import jwt from 'jsonwebtoken';
import type { CookieOptions } from 'express';
import type { ObjectId } from 'mongodb';

export const TOKEN_COOKIE = 'token';
const TOKEN_TTL = '7d';

function jwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not set');
  return secret;
}

// The token only identifies the user. Roles and permissions are looked up per
// request, because org admins and project owners can change them at any time.
export function signToken(userId: ObjectId): string {
  return jwt.sign({}, jwtSecret(), { subject: userId.toHexString(), expiresIn: TOKEN_TTL });
}

// Returns the user id, or null for a missing, expired or tampered token.
export function verifyToken(token: string): string | null {
  try {
    const payload = jwt.verify(token, jwtSecret());
    return typeof payload === 'object' && typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}

export function cookieOptions(): CookieOptions {
  const isProd = process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    // Secure cookies require HTTPS; set COOKIE_SECURE=false for a plain-HTTP deployment.
    secure: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : isProd,
    sameSite: isProd ? 'strict' : 'lax',
    maxAge: 1000 * 60 * 60 * 24 * 7,
  };
}
