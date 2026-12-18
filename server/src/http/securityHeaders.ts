// Security headers for the app's own pages and API answers (docs/design.md §2 "Security
// headers"): the built client (served by Express in production) and /api. The Delivery
// API, signed files and the draw.io editor keep their own headers, and routes that set a
// stricter Content-Security-Policy (asset files) replace this one. The Vite dev server
// never sends these.
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import type { RequestHandler } from 'express';
import { secureCookies } from '../services/authTokens';

// A browser ends a script at "</script" followed by whitespace, "/" or ">", so "</script >"
// and "</script foo>" count too, and "</scripts>" doesn't.
const INLINE_SCRIPT = /<script(\s[^>]*)?>([\s\S]*?)<\/script(?:[\s/][^>]*)?>/gi;

// CSP hashes of the inline scripts in an HTML page (index.html's color-scheme script), so
// they run without allowing inline scripts in general. A script with a src isn't inline.
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const [, attrs = '', body = ''] of html.matchAll(INLINE_SCRIPT)) {
    if (/\ssrc\s*=/i.test(attrs)) continue;
    hashes.push(`'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`);
  }
  return hashes;
}

// The hashes of the built client's index.html, read once when the app starts.
function clientScriptHashes(clientDist: string | undefined): string[] {
  if (!clientDist) return [];
  try {
    return inlineScriptHashes(fs.readFileSync(path.join(clientDist, 'index.html'), 'utf8'));
  } catch {
    return [];
  }
}

export function securityHeaders(clientDist?: string): RequestHandler {
  const csp = [
    "default-src 'self'",
    ["script-src 'self'", ...clientScriptHashes(clientDist)].join(' '),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",   // Vite inlines small font files (the bundled Roboto) as data: URLs
    "frame-src 'self' https: http:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join('; ');
  const headers: Record<string, string> = {
    'Content-Security-Policy': csp,
    'X-Frame-Options': 'SAMEORIGIN',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  };
  // Only over HTTPS, which secure cookies already require.
  if (secureCookies()) headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  return (_req, res, next) => {
    res.set(headers);
    next();
  };
}
