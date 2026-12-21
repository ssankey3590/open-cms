// The Preview Delivery API (docs/design.md §5 "Frontend", §8), mounted at /v1/preview.
// Read-only access to live draft entries (excluding trashed entries), authenticated with a
// preview token:
//   Authorization: Bearer gpt_…
// CORS restricted to configured environment Site URLs (and CORS_ORIGIN), never cached
// (no-store), IP rate-limited before DB lookups and per-token rate-limited after auth.
import cors from 'cors';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { PREVIEW_TOKEN_PREFIX, UID_PATTERN, localizedValues, originOf, projectFields, resolveSchema, type FieldDef } from '@opencms/shared';
import type { EntryDoc } from '../db/schema';
import { collections } from '../db/mongo';
import { forProject } from '../db/projectScope';
import { HttpError, badRequest, notFound } from '../http/errors';
import { previewRateLimit } from '../http/rateLimit';
import { parseId } from '../http/validate';
import { assetsByIds, deliveryAsset, expandAssets } from '../services/assets';
import { parseInclude, resolveIncludes } from '../services/deliveryInclude';
import { QueryError, parseOrder, parseProjection, parseSearchQuery, parseWhere } from '../services/deliveryQuery';
import { loadContentTypeContext, notTrashed } from '../services/entries';
import { runGraphQL } from '../services/graphql';
import { chainFor, projectLocales } from '../services/locales';
import { draftDeliveryEntry } from '../services/publishing';
import { loadGlobalFieldMap } from '../services/schemas';
import { loadTaxonomyMap } from '../services/taxonomies';
import { projectTypes } from '../services/types';
import { hashToken, rateLimit } from './delivery';

async function authenticatePreview(req: Request, res: Response, next: NextFunction) {
  const token = req.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const unauthorized = (message: string) => {
    res.set('WWW-Authenticate', 'Bearer');
    return new HttpError(401, message);
  };
  if (!token?.startsWith(PREVIEW_TOKEN_PREFIX)) throw unauthorized('Send a preview token: Authorization: Bearer gpt_…');

  const doc = await collections().deliveryTokens.findOne({ hash: hashToken(token) });
  if (!doc || !doc.preview) throw unauthorized('Unknown or revoked preview token');
  if (doc.expiresAt && doc.expiresAt < new Date()) throw unauthorized('This preview token has expired');

  rateLimit(doc._id.toHexString(), res);
  if (!doc.lastUsedAt || Date.now() - doc.lastUsedAt.getTime() > 60_000) {
    await collections().deliveryTokens.updateOne({ _id: doc._id }, { $set: { lastUsedAt: new Date() } });
  }
  req.delivery = { projectId: doc.projectId, environment: doc.environment, tokenId: doc._id, createdBy: doc.createdBy };
  next();
}

async function allowedPreviewOrigins(): Promise<Set<string>> {
  const allowed = new Set<string>();
  if (process.env.CORS_ORIGIN) {
    for (const raw of process.env.CORS_ORIGIN.split(',')) {
      const origin = originOf(raw);
      if (origin) allowed.add(origin);
    }
  }
  const envs = await collections().environments
    .find({ baseUrl: { $type: 'string', $ne: '' } }, { projection: { baseUrl: 1 } })
    .toArray();
  for (const env of envs) {
    const origin = env.baseUrl ? originOf(env.baseUrl) : null;
    if (origin) allowed.add(origin);
  }
  return allowed;
}

const router = Router();

router.use(previewRateLimit);
router.use(async (req: Request, res: Response, next: NextFunction) => {
  const reqOrigin = req.get('origin');
  if (!reqOrigin) { next(); return; }
  const allowed = await allowedPreviewOrigins();
  let matched: string | undefined;
  for (const candidate of allowed) {
    if (candidate === reqOrigin) { matched = candidate; break; }
  }
  cors({
    origin: matched ? [matched] : false,
    methods: ['GET', 'POST'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    exposedHeaders: ['Retry-After', 'X-RateLimit-Limit', 'X-RateLimit-Remaining'],
    maxAge: 600,
  })(req, res, next);
});
router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.vary('Authorization');
  next();
});
router.use(authenticatePreview);

const repos = (req: Request) => forProject(req.delivery!.projectId);
const uidParam = (v: string, what = 'Content type') => { if (!UID_PATTERN.test(v)) throw notFound(`${what} not found`); return v; };

async function localeChain(req: Request, code: unknown): Promise<string[]> {
  const project = await collections().projects.findOne({ _id: req.delivery!.projectId });
  if (!project) throw notFound('Project not found');
  return chainFor(project, typeof code === 'string' && code ? code.toLowerCase() : undefined);
}

function localizedDraft(e: EntryDoc, schema: FieldDef[], chain: string[]) {
  const base = draftDeliveryEntry(e);
  const fields = chain.length > 1 ? localizedValues(schema, e.fields, e.translations, chain) : structuredClone(e.fields);
  return { ...base, locale: chain[0]!, fields };
}

async function contextFor(req: Request, uid: string) {
  const ctx = await loadContentTypeContext(repos(req), uidParam(uid));
  if (!ctx) throw notFound('Content type not found');
  return ctx;
}

async function asQueryError<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof QueryError) throw badRequest(err.message, { code: 'invalid_query' });
    throw err;
  }
}

router.get('/content-types', async (req: Request, res: Response) => {
  const r = repos(req);
  const [list, globals] = await Promise.all([r.contentTypes.find().sort({ uid: 1 }).toArray(), loadGlobalFieldMap(r)]);
  res.json({
    contentTypes: list.map(ct => ({
      uid: ct.uid, title: ct.title, description: ct.description, titleField: ct.titleField,
      urlPattern: ct.urlPattern ?? null, singleton: ct.singleton === true, version: ct.version,
      schema: resolveSchema(ct.schema, globals),
    })),
  });
});

router.get('/types', async (req: Request, res: Response) => {
  const project = await collections().projects.findOne({ _id: req.delivery!.projectId });
  if (!project) throw notFound('Project not found');
  res.type('text/plain').send(await projectTypes(project));
});

router.get('/content-types/:uid', async (req: Request<{ uid: string }>, res: Response) => {
  const { doc, resolved } = await contextFor(req, req.params.uid);
  res.json({
    uid: doc.uid, title: doc.title, description: doc.description, titleField: doc.titleField,
    urlPattern: doc.urlPattern ?? null, singleton: doc.singleton === true, version: doc.version, schema: resolved,
  });
});

// GET /content-types/:uid/singleton — live draft of a singleton content type
router.get('/content-types/:uid/singleton', async (req: Request<{ uid: string }>, res: Response) => {
  const ctx = await contextFor(req, req.params.uid);
  if (!ctx.doc.singleton) throw notFound('This content type is not a singleton');
  const include = await asQueryError(() => parseInclude(listQuery.shape.include.parse(req.query.include)));
  const only = listQuery.shape.only.parse(req.query.only);
  const except = listQuery.shape.except.parse(req.query.except);
  const projection = await asQueryError(() => parseProjection(only, except, ctx.resolved));
  const e = await repos(req).entries.findOne({ contentTypeUid: ctx.doc.uid, ...notTrashed });
  if (!e) throw notFound('Entry not found');
  const chain = await localeChain(req, req.query.locale);
  const entry = localizedDraft(e, ctx.resolved, chain);
  await asQueryError(() => resolveIncludes(repos(req), req.delivery!.environment, ctx.resolved, [entry.fields], include, chain, { preview: true }));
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
  include: z.string().max(500).optional(),
  locale: z.string().max(40).optional(),
});

// GET /content-types/:uid/entries — live drafts (excluding trashed)
router.get('/content-types/:uid/entries', async (req: Request<{ uid: string }>, res: Response) => {
  const query = listQuery.parse(req.query);
  const ctx = await contextFor(req, req.params.uid);
  const r = repos(req);
  const chain = await localeChain(req, query.locale);
  const localeOpts = { locale: chain[0], defaultLocale: chain[chain.length - 1] };
  const taxonomies = query.where ? await loadTaxonomyMap(r) : {};
  const { filter, search, sort, include, projection } = await asQueryError(() => ({
    filter: parseWhere(query.where, ctx.resolved, { preview: true, taxonomies, ...localeOpts }),
    search: parseSearchQuery(query.q, ctx.resolved, { preview: true }),
    sort: parseOrder(query.order, ctx.resolved, { preview: true, ...localeOpts }),
    include: parseInclude(query.include),
    projection: parseProjection(query.only, query.except, ctx.resolved),
  }));
  const scope = { contentTypeUid: ctx.doc.uid, ...notTrashed };
  const combined = { $and: [scope, filter, search] };
  const [entries, count] = await Promise.all([
    r.entries.find(combined).sort(sort).skip(query.skip).limit(query.limit).toArray(),
    query.count === 'true' ? r.entries.countDocuments(combined) : Promise.resolve(undefined),
  ]);
  const out = entries.map(e => localizedDraft(e, ctx.resolved, chain));
  await asQueryError(() => resolveIncludes(r, req.delivery!.environment, ctx.resolved, out.map(e => e.fields), include, chain, { preview: true }));
  await expandAssets(r, ctx.resolved, out.map(e => e.fields));
  if (projection) {
    for (const e of out) e.fields = projectFields(e.fields, ctx.resolved, projection);
  }
  res.json({ entries: out, ...(count !== undefined && { count }) });
});

// GET /content-types/:uid/entries/:id — one live draft
router.get('/content-types/:uid/entries/:id', async (req: Request<{ uid: string; id: string }>, res: Response) => {
  const include = await asQueryError(() => parseInclude(listQuery.shape.include.parse(req.query.include)));
  const only = listQuery.shape.only.parse(req.query.only);
  const except = listQuery.shape.except.parse(req.query.except);
  const e = await repos(req).entries.findOne({
    contentTypeUid: uidParam(req.params.uid), _id: parseId(req.params.id), ...notTrashed,
  });
  if (!e) throw notFound('Entry not found');
  const ctx = await contextFor(req, e.contentTypeUid);
  const projection = await asQueryError(() => parseProjection(only, except, ctx.resolved));
  const chain = await localeChain(req, req.query.locale);
  const entry = localizedDraft(e, ctx.resolved, chain);
  await asQueryError(() => resolveIncludes(repos(req), req.delivery!.environment, ctx.resolved, [entry.fields], include, chain, { preview: true }));
  await expandAssets(repos(req), ctx.resolved, [entry.fields]);
  if (projection) entry.fields = projectFields(entry.fields, ctx.resolved, projection);
  res.json({ entry });
});

const graphqlBody = z.object({
  query: z.string().min(1),
  variables: z.record(z.string(), z.unknown()).nullish(),
  operationName: z.string().max(200).nullish(),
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

// POST /graphql — live drafts through GraphQL
router.post('/graphql', async (req: Request, res: Response) => {
  const parsed = graphqlBody.safeParse(req.body);
  if (!parsed.success) throw badRequest('Send JSON: { "query": "…", "variables": { … } }');
  const { status, body } = await runGraphQL(req.delivery!.projectId, req.delivery!.environment, parsed.data, { preview: true });
  res.status(status).json(body);
});

router.get('/locales', async (req: Request, res: Response) => {
  const project = await collections().projects.findOne({ _id: req.delivery!.projectId });
  if (!project) throw notFound('Project not found');
  res.json(projectLocales(project));
});

router.get('/assets/:id', async (req: Request<{ id: string }>, res: Response) => {
  const a = (await assetsByIds(repos(req), [req.params.id])).get(req.params.id);
  if (!a) throw notFound('Asset not found');
  res.json({ asset: deliveryAsset(a) });
});

router.use(() => { throw notFound('Endpoint not found'); });

export default router;
