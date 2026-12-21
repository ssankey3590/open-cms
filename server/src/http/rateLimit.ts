// The API's request limit (docs/design.md §2, "Request limits"). Every request to /api but
// the health check counts: for the person, when the sign-in cookie says who they are, and
// otherwise for the address it comes from (personal access tokens, signing in, anyone not
// signed in), so made-up tokens can't each get an allowance of their own. Past
// API_RATE_LIMIT requests a minute (default 1000): 429 rate_limited with Retry-After.
// Counted in memory, like the Delivery API's per-token limit: one app container serves it.
import type { NextFunction, Request, Response } from 'express';
import { MemoryStore, ipKeyGenerator, rateLimit, type AugmentedRequest } from 'express-rate-limit';
import { TOKEN_COOKIE, verifyToken } from '../services/authTokens';
import { HttpError } from './errors';

export const API_RATE_LIMIT = { perMinute: 1000, windowMs: 60_000 } as const;

const store = new MemoryStore();
const previewStore = new MemoryStore();
const publicAssetStore = new MemoryStore();
const publicDiagramStore = new MemoryStore();

// Who a request counts for. Only the cookie's signature is checked here (no database), so
// only a cookie the app made names a person; requireAuth then checks its session as usual.
// A bearer token wins over the cookie there, so here too.
export function requester(req: Request): string {
  const claims = req.get('authorization') ? null : verifyToken(req.cookies?.[TOKEN_COOKIE] ?? '');
  return claims ? `person:${claims.userId}` : `address:${ipKeyGenerator(req.ip ?? '')}`;
}

function tooManyRequests(req: Request, res: Response, next: NextFunction) {
  const resetTime = (req as AugmentedRequest).rateLimit?.resetTime;
  const seconds = Math.max(1, Math.ceil(((resetTime?.getTime() ?? 0) - Date.now()) / 1000));
  res.set('Retry-After', String(seconds));
  next(new HttpError(429, `Too many requests. Try again in ${seconds} second${seconds === 1 ? '' : 's'}.`, { code: 'rate_limited', retryAfter: seconds }));
}

export const apiRateLimit = rateLimit({
  windowMs: API_RATE_LIMIT.windowMs,
  limit: () => Number(process.env.API_RATE_LIMIT) || API_RATE_LIMIT.perMinute,
  keyGenerator: requester,
  store,
  // X-RateLimit-Limit / -Remaining / -Reset, as the Delivery API sends.
  legacyHeaders: true,
  standardHeaders: false,
  handler: tooManyRequests,
});

// IP-level guard for /v1/preview before token lookup and CORS origin lookup touch MongoDB.
// Valid tokens are additionally rate-limited per token via DELIVERY_RATE_LIMIT (routes/delivery.ts).
export const previewRateLimit = rateLimit({
  windowMs: API_RATE_LIMIT.windowMs,
  limit: () => Number(process.env.PREVIEW_RATE_LIMIT) || Math.max(API_RATE_LIMIT.perMinute, Number(process.env.DELIVERY_RATE_LIMIT) || 600),
  keyGenerator: (req: Request) => `address:${ipKeyGenerator(req.ip ?? '')}`,
  store: previewStore,
  // Per-token X-RateLimit-* headers are set by authenticatePreview once the token is verified.
  legacyHeaders: false,
  standardHeaders: false,
  handler: tooManyRequests,
});

// IP-level guard for public signed asset URLs (/v1/assets/:id/:version/:sig/:filename).
export const publicAssetRateLimit = rateLimit({
  windowMs: API_RATE_LIMIT.windowMs,
  limit: () => Number(process.env.PUBLIC_ASSET_RATE_LIMIT) || Math.max(API_RATE_LIMIT.perMinute, 1000),
  keyGenerator: (req: Request) => `address:${ipKeyGenerator(req.ip ?? '')}`,
  store: publicAssetStore,
  legacyHeaders: false,
  standardHeaders: false,
  handler: tooManyRequests,
});

// IP-level guard for public signed diagram URLs (/v1/diagrams/:projectId/:id/:file).
export const publicDiagramRateLimit = rateLimit({
  windowMs: API_RATE_LIMIT.windowMs,
  limit: () => Number(process.env.PUBLIC_DIAGRAM_RATE_LIMIT) || Math.max(API_RATE_LIMIT.perMinute, 1000),
  keyGenerator: (req: Request) => `address:${ipKeyGenerator(req.ip ?? '')}`,
  store: publicDiagramStore,
  legacyHeaders: false,
  standardHeaders: false,
  handler: tooManyRequests,
});

// Tests start each case with fresh counts.
export async function resetApiRateLimits(): Promise<void> {
  await Promise.all([store.resetAll(), previewStore.resetAll(), publicAssetStore.resetAll(), publicDiagramStore.resetAll()]);
}
