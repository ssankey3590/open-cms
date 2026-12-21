// The Delivery API (docs/design.md §8), mounted at /v1/delivery. Read-only access to
// one environment's published content, with a delivery token:
//   Authorization: Bearer gdt_…
// Open CORS (no cookies are involved), ETags for revalidation, rate-limited per token.
import { createHash } from 'node:crypto';
import cors from 'cors';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { DELIVERY_TOKEN_PREFIX, OUTPUT_FORMATS, OUTPUT_FORMAT_EXTENSIONS, SYNC_PAGE_LIMIT, UID_PATTERN, localizedValues, projectFields, resolveSchema, type FieldDef } from '@opencms/shared';
import type { PublishedEntryDoc } from '../db/schema';
import { collections, withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { ExportDoc } from '../db/schema';
import { HttpError, badRequest, notFound } from '../http/errors';
import { parseBody, parseId } from '../http/validate';
import { checkFormat, exportContentType, templateFormats, templateForExport } from '../services/documents';
import { parseInclude, resolveIncludes } from '../services/deliveryInclude';
import { QueryError, parseOrder, parseProjection, parseSearchQuery, parseWhere } from '../services/deliveryQuery';
import { runSync } from '../services/sync';
import { loadContentTypeContext } from '../services/entries';
import { enqueueJob } from '../services/jobs';
import { deliveryEntry } from '../services/publishing';
import { loadGlobalFieldMap } from '../services/schemas';
import { getStore } from '../services/storage';
import { projectTypes } from '../services/types';
import { runGraphQL } from '../services/graphql';
import { assetsByIds, deliveryAsset, expandAssets } from '../services/assets';
import { chainFor, projectLocales, publishedLocaleFilter, resolvePublishedChain } from '../services/locales';
import { loadTaxonomyMap } from '../services/taxonomies';

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

// Requests per token per minute (DELIVERY_RATE_LIMIT, default 600). One app container
// serves the API, so counting in memory is enough.
const rateLimitPerMinute = () => Number(process.env.DELIVERY_RATE_LIMIT) || 600;
const WINDOW_MS = 60_000;
const windows = new Map<string, { start: number; count: number }>();

export function resetRateLimits() {
  windows.clear();
}

export function rateLimit(tokenId: string, res: Response) {
  const now = Date.now();
  let w = windows.get(tokenId);
  if (!w || now - w.start >= WINDOW_MS) {
    w = { start: now, count: 0 };
    windows.set(tokenId, w);
    if (windows.size > 10_000) for (const [k, v] of windows) if (now - v.start >= WINDOW_MS) windows.delete(k);
  }
  w.count++;
  const limit = rateLimitPerMinute();
  res.set('X-RateLimit-Limit', String(limit));
  res.set('X-RateLimit-Remaining', String(Math.max(0, limit - w.count)));
  if (w.count > limit) {
    res.set('Retry-After', String(Math.ceil((w.start + WINDOW_MS - now) / 1000)));
    throw new HttpError(429, 'Too many requests for this token. Slow down and retry later.');
  }
}

async function authenticate(req: Request, res: Response, next: NextFunction) {
  const token = req.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const unauthorized = (message: string) => {
    res.set('WWW-Authenticate', 'Bearer');
    return new HttpError(401, message);
  };
  if (!token?.startsWith(DELIVERY_TOKEN_PREFIX)) throw unauthorized('Send a delivery token: Authorization: Bearer gdt_…');

  const doc = await collections().deliveryTokens.findOne({ hash: hashToken(token) });
  if (!doc || doc.preview) throw unauthorized('Unknown or revoked delivery token');
  if (doc.expiresAt && doc.expiresAt < new Date()) throw unauthorized('This delivery token has expired');

  rateLimit(doc._id.toHexString(), res);
  // Record use at most once a minute, not on every request.
  if (!doc.lastUsedAt || Date.now() - doc.lastUsedAt.getTime() > 60_000) {
    await collections().deliveryTokens.updateOne({ _id: doc._id }, { $set: { lastUsedAt: new Date() } });
  }
  req.delivery = { projectId: doc.projectId, environment: doc.environment, tokenId: doc._id, createdBy: doc.createdBy };
  next();
}

const router = Router();

router.use(cors({
  origin: '*',
  methods: ['GET', 'POST'],
  allowedHeaders: ['Authorization', 'Content-Type', 'If-None-Match'],
  exposedHeaders: ['ETag', 'Retry-After', 'X-RateLimit-Limit', 'X-RateLimit-Remaining'],
  maxAge: 600,
}));
router.use((_req, res, next) => {
  // Responses may be cached, but must be revalidated (ETag) and differ per token.
  res.set('Cache-Control', 'no-cache');
  res.set('Vary', 'Authorization');
  next();
});
router.use(authenticate);

const repos = (req: Request) => forProject(req.delivery!.projectId);

// The fallback chain for ?locale= (the default locale when it isn't given); 400 for an unknown locale.
async function localeChain(req: Request, code: unknown): Promise<string[]> {
  const project = await collections().projects.findOne({ _id: req.delivery!.projectId });
  if (!project) throw notFound('Project not found');
  return chainFor(project, typeof code === 'string' && code ? code.toLowerCase() : undefined);
}

// A published entry in the response's locale.
function localizedEntry(p: PublishedEntryDoc, schema: FieldDef[], chain: string[]) {
  const e = deliveryEntry(p);
  return { ...e, locale: chain[0]!, fields: chain.length > 1 ? localizedValues(schema, p.fields, p.translations, chain) : e.fields };
}
const uidParam = (v: string, what = 'Content type') => { if (!UID_PATTERN.test(v)) throw notFound(`${what} not found`); return v; };

async function contextFor(req: Request, uid: string) {
  const ctx = await loadContentTypeContext(repos(req), uidParam(uid));
  if (!ctx) throw notFound('Content type not found');
  return ctx;
}

// GET /content-types — every content type with its schema (global fields resolved), for code generation.
router.get('/content-types', async (req: Request, res: Response) => {
  const r = repos(req);
  const [list, globals] = await Promise.all([r.contentTypes.find().sort({ uid: 1 }).toArray(), loadGlobalFieldMap(r)]);
  res.json({
    contentTypes: list.map(ct => ({
      uid: ct.uid, title: ct.title, description: ct.description, titleField: ct.titleField, singleton: ct.singleton === true, version: ct.version,
      schema: resolveSchema(ct.schema, globals),
    })),
  });
});

// GET /types — TypeScript types for this project's entries, as this API returns them:
//   curl -H "Authorization: Bearer $TOKEN" https://…/v1/delivery/types -o src/opencms.ts
router.get('/types', async (req: Request, res: Response) => {
  const project = await collections().projects.findOne({ _id: req.delivery!.projectId });
  if (!project) throw notFound('Project not found');
  res.type('text/plain').send(await projectTypes(project));
});

// GET /content-types/:uid
router.get('/content-types/:uid', async (req: Request<{ uid: string }>, res: Response) => {
  const { doc, resolved } = await contextFor(req, req.params.uid);
  res.json({ uid: doc.uid, title: doc.title, description: doc.description, titleField: doc.titleField, singleton: doc.singleton === true, version: doc.version, schema: resolved });
});

// GET /content-types/:uid/singleton?include=author&locale=fr&only=title
// Returns the single published entry of a singleton content type (404 if not a singleton or not published).
router.get('/content-types/:uid/singleton', async (req: Request<{ uid: string }>, res: Response) => {
  const include = await asQueryError(() => parseInclude(listQuery.shape.include.parse(req.query.include)));
  const strictLocale = listQuery.shape.strictLocale.parse(req.query.strictLocale) === 'true';
  const only = listQuery.shape.only.parse(req.query.only);
  const except = listQuery.shape.except.parse(req.query.except);
  const ctx = await contextFor(req, req.params.uid);
  const projection = await asQueryError(() => parseProjection(only, except, ctx.resolved));
  if (!ctx.doc.singleton) throw notFound('This content type is not a singleton');
  const p = await repos(req).published.findOne({
    environment: req.delivery!.environment, contentTypeUid: ctx.doc.uid,
  });
  if (!p) throw notFound('Entry not found');
  const chain = await localeChain(req, req.query.locale);
  const effectiveChain = resolvePublishedChain(p.publishedLocales, chain, strictLocale);
  if (!effectiveChain) throw notFound('Entry not found');
  const entry = localizedEntry(p, ctx.resolved, effectiveChain);
  await asQueryError(() => resolveIncludes(repos(req), req.delivery!.environment, ctx.resolved, [entry.fields], include, effectiveChain));
  await expandAssets(repos(req), ctx.resolved, [entry.fields]);
  if (projection) entry.fields = projectFields(entry.fields, ctx.resolved, projection);
  res.json({ entry });
});

const listQuery = z.object({
  where: z.string().optional(),
  q: z.string().optional(),
  only: z.string().max(1000).optional(),
  except: z.string().max(1000).optional(),
  order: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  skip: z.coerce.number().int().min(0).max(10_000).default(0),
  count: z.enum(['true', 'false']).optional(),
  include: z.string().max(500).optional(),   // reference paths to resolve: include=author,related
  locale: z.string().max(40).optional(),     // e.g. fr-fr; values fall back to the default locale
  strictLocale: z.enum(['true', 'false']).optional(), // when true, only entries directly published in `locale`
});

// Query errors (bad `where`, `order`, `q`, `only`/`except` or `include`) are the client's: 400.
async function asQueryError<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof QueryError) throw badRequest(err.message, { code: 'invalid_query' });
    throw err;
  }
}

// GET /content-types/:uid/entries?where={…}&q=…&only=…&order=-published_at&limit=&skip=&count=true&include=author
router.get('/content-types/:uid/entries', async (req: Request<{ uid: string }>, res: Response) => {
  const query = listQuery.parse(req.query);
  const ctx = await contextFor(req, req.params.uid);
  const chain = await localeChain(req, query.locale);
  const strictLocale = query.strictLocale === 'true';
  const localeOpts = { locale: chain[0], defaultLocale: chain[chain.length - 1] };
  const taxonomies = query.where ? await loadTaxonomyMap(repos(req)) : {};
  const { filter, search, sort, include, projection } = await asQueryError(() => ({
    filter: parseWhere(query.where, ctx.resolved, { taxonomies, ...localeOpts }),
    search: parseSearchQuery(query.q, ctx.resolved),
    sort: parseOrder(query.order, ctx.resolved, localeOpts),
    include: parseInclude(query.include),
    projection: parseProjection(query.only, query.except, ctx.resolved),
  }));
  const scope = { environment: req.delivery!.environment, contentTypeUid: ctx.doc.uid };
  const localeVis = publishedLocaleFilter(chain, strictLocale);
  const combined = { $and: [scope, localeVis, filter, search] };
  const r = repos(req);
  const [entries, count] = await Promise.all([
    r.published.find(combined).sort(sort).skip(query.skip).limit(query.limit).toArray(),
    query.count === 'true' ? r.published.countDocuments(combined) : Promise.resolve(undefined),
  ]);
  const out = entries.map(p => localizedEntry(p, ctx.resolved, resolvePublishedChain(p.publishedLocales, chain, strictLocale) ?? chain));
  // Includes first: they need the reference ids, and expand assets in the linked entries.
  await asQueryError(() => resolveIncludes(r, req.delivery!.environment, ctx.resolved, out.map(e => e.fields), include, chain));
  await expandAssets(r, ctx.resolved, out.map(e => e.fields));
  if (projection) {
    for (const e of out) e.fields = projectFields(e.fields, ctx.resolved, projection);
  }
  res.json({ entries: out, ...(count !== undefined && { count }) });
});

// GET /content-types/:uid/entries/:id?include=author&only=title
router.get('/content-types/:uid/entries/:id', async (req: Request<{ uid: string; id: string }>, res: Response) => {
  const include = await asQueryError(() => parseInclude(listQuery.shape.include.parse(req.query.include)));
  const strictLocale = listQuery.shape.strictLocale.parse(req.query.strictLocale) === 'true';
  const only = listQuery.shape.only.parse(req.query.only);
  const except = listQuery.shape.except.parse(req.query.except);
  const p = await repos(req).published.findOne({
    environment: req.delivery!.environment, contentTypeUid: uidParam(req.params.uid), entryId: parseId(req.params.id),
  });
  if (!p) throw notFound('Entry not found');
  const ctx = await contextFor(req, p.contentTypeUid);
  const projection = await asQueryError(() => parseProjection(only, except, ctx.resolved));
  const chain = await localeChain(req, req.query.locale);
  const effectiveChain = resolvePublishedChain(p.publishedLocales, chain, strictLocale);
  if (!effectiveChain) throw notFound('Entry not found');
  const entry = localizedEntry(p, ctx.resolved, effectiveChain);
  await asQueryError(() => resolveIncludes(repos(req), req.delivery!.environment, ctx.resolved, [entry.fields], include, effectiveChain));
  await expandAssets(repos(req), ctx.resolved, [entry.fields]);
  if (projection) entry.fields = projectFields(entry.fields, ctx.resolved, projection);
  res.json({ entry });
});

const syncQuery = z.object({
  initial: z.enum(['true', 'false']).optional(),
  syncToken: z.string().max(1000).optional(),
  nextPageToken: z.string().max(1000).optional(),
  contentType: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(SYNC_PAGE_LIMIT).default(SYNC_PAGE_LIMIT),
  locale: z.string().max(40).optional(),
});

// GET /sync — paginated initial sync (?initial=true) and incremental delta sync (?syncToken=...)
router.get('/sync', async (req: Request, res: Response) => {
  const query = syncQuery.parse(req.query);
  const result = await runSync(req.delivery!.projectId, req.delivery!.environment, {
    initial: query.initial === 'true',
    syncToken: query.syncToken,
    nextPageToken: query.nextPageToken,
    contentType: query.contentType,
    limit: query.limit,
    locale: query.locale,
  });
  res.json(result);
});

const graphqlBody = z.object({
  query: z.string().min(1),
  variables: z.record(z.string(), z.unknown()).nullish(),
  operationName: z.string().max(200).nullish(),
});

// POST /graphql — the same published content through GraphQL (services/graphql.ts)
router.post('/graphql', async (req: Request, res: Response) => {
  const parsed = graphqlBody.safeParse(req.body);
  if (!parsed.success) throw badRequest('Send JSON: { "query": "…", "variables": { … } }');
  const { status, body } = await runGraphQL(req.delivery!.projectId, req.delivery!.environment, parsed.data);
  res.status(status).json(body);
});

// GET /taxonomies — the project's taxonomies and hierarchical terms
router.get('/taxonomies', async (req: Request, res: Response) => {
  const list = await repos(req).taxonomies.find().sort({ name: 1 }).toArray();
  res.json({
    taxonomies: list.map(t => ({ uid: t.uid, name: t.name, description: t.description, terms: t.terms })),
  });
});

// GET /taxonomies/:uid — one taxonomy with its terms
router.get('/taxonomies/:uid', async (req: Request<{ uid: string }>, res: Response) => {
  const t = await repos(req).taxonomies.findOne({ uid: uidParam(req.params.uid, 'Taxonomy') });
  if (!t) throw notFound('Taxonomy not found');
  res.json({ taxonomy: { uid: t.uid, name: t.name, description: t.description, terms: t.terms } });
});

// GET /locales — the project's locales, for ?locale=
router.get('/locales', async (req: Request, res: Response) => {
  const project = await collections().projects.findOne({ _id: req.delivery!.projectId });
  if (!project) throw notFound('Project not found');
  res.json(projectLocales(project));
});

// GET /assets/:id — one asset of the project, with its public URL
router.get('/assets/:id', async (req: Request<{ id: string }>, res: Response) => {
  const a = (await assetsByIds(repos(req), [req.params.id])).get(req.params.id);
  if (!a) throw notFound('Asset not found');
  res.json({ asset: deliveryAsset(a) });
});

// GET /content-types/:uid/templates — templates a render can use (besides the default)
router.get('/content-types/:uid/templates', async (req: Request<{ uid: string }>, res: Response) => {
  const list = await repos(req).templates.find({ contentTypeUid: uidParam(req.params.uid) }, { projection: { name: 1, kind: 1 } }).sort({ name: 1 }).toArray();
  res.json({ templates: list.map(t => ({ id: t._id.toHexString(), name: t.name, formats: templateFormats(t) })) });
});

const MAX_PENDING_RENDERS = 5;

const renderBody = z.object({
  format: z.enum(OUTPUT_FORMATS).default('pdf'),
  locale: z.string().max(40).optional(),
  template: z.string().optional(),   // a template id; the generated default when left out
});

// POST /content-types/:uid/entries/:id/render — renders the published version as a PDF
// or Word file in the background. 202 with a URL to check.
router.post('/content-types/:uid/entries/:id/render', async (req: Request<{ uid: string; id: string }>, res: Response) => {
  const body = parseBody(renderBody, req.body);
  const r = repos(req);
  const { environment, tokenId, projectId, createdBy } = req.delivery!;
  const published = await r.published.findOne({ environment, contentTypeUid: uidParam(req.params.uid), entryId: parseId(req.params.id) });
  if (!published) throw notFound('Entry not found');
  const ctx = await contextFor(req, published.contentTypeUid);
  const template = await templateForExport(r, ctx, body.template ? parseId(body.template) : null);
  if (!template) throw notFound('Template not found');
  checkFormat(template, body.format);

  if (await r.exports.countDocuments({ tokenId, status: { $in: ['queued', 'running'] } }) >= MAX_PENDING_RENDERS) {
    throw new HttpError(429, 'Wait for this token’s other renders to finish first.');
  }
  const exp: ExportDoc = {
    _id: new ObjectId(), projectId, entryId: published.entryId, entryTitle: published.title,
    templateId: body.template ? parseId(body.template) : null, templateName: template.name, format: body.format,
    environment, tokenId, status: 'queued', createdBy, createdAt: new Date(),
    ...(body.locale && { locale: (await localeChain(req, body.locale))[0] }),
  };
  await withTransaction(async session => {
    await r.exports.insertOne(exp, { session });
    await enqueueJob('export', { projectId: projectId.toHexString(), exportId: exp._id.toHexString() }, session);
  });
  res.status(202).json({ render: renderDto(exp) });
});

const renderDto = (e: ExportDoc) => ({
  id: e._id.toHexString(),
  status: e.status,
  format: e.format,
  statusUrl: `/v1/delivery/renders/${e._id.toHexString()}`,
  ...(e.status === 'done' && { fileUrl: `/v1/delivery/renders/${e._id.toHexString()}/file`, filename: e.filename, size: e.size }),
  ...(e.error && { error: e.error }),
});

async function loadRender(req: Request<{ id: string }>) {
  const exp = await repos(req).exports.findOne({ _id: parseId(req.params.id), tokenId: req.delivery!.tokenId });
  if (!exp) throw notFound('Render not found');
  return exp;
}

// GET /renders/:id — only the token that asked for a render can see it
router.get('/renders/:id', async (req: Request<{ id: string }>, res: Response) => {
  res.json({ render: renderDto(await loadRender(req)) });
});

// GET /renders/:id/file
router.get('/renders/:id/file', async (req: Request<{ id: string }>, res: Response) => {
  const exp = await loadRender(req);
  if (exp.status !== 'done' || !exp.objectKey) throw notFound('The file isn’t ready');
  const file = await getStore().get(exp.objectKey);
  const filename = exp.filename ?? `document.${OUTPUT_FORMAT_EXTENSIONS[exp.format]}`;
  res.set({
    'Content-Type': exportContentType(exp),
    'Content-Disposition': `attachment; filename="${filename.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(file);
});

// Delivery clients see JSON errors, never the app's HTML.
router.use(() => { throw notFound('Endpoint not found'); });

export default router;
