import express, { Router, type Request, type Response } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import {
  ASSET_KINDS,
  ASSET_LIMITS,
  ASSET_TYPES,
  MAX_ASSET_COPYRIGHT_LENGTH,
  MAX_ASSET_CREDIT_LENGTH,
  MAX_ASSET_TAG_LENGTH,
  assetTagProblem,
  assetTypeFor,
  focalPointProblem,
  normalizeAssetTags,
  parseTransform,
  type AssetKind,
  type FocalPoint,
} from '@opencms/shared';
import { collections, withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { AssetDoc } from '../db/schema';
import { HttpError, badRequest, forbidden, notFound } from '../http/errors';
import { publicAssetRateLimit } from '../http/rateLimit';
import { fileBody, objectIdString, parseBody, parseId } from '../http/validate';
import { requireAnyPermission, requirePermission } from '../middleware/access';
import { claimFolder } from '../services/assetFolders';
import {
  assetDto,
  assetFile,
  deleteAssetFiles,
  deleteAssetVariants,
  fileHeaders,
  inspectUpload,
  originalKey,
  validSignature,
} from '../services/assets';
import {
  assetTrashList,
  canDeleteAssetForever,
  canTrashOrRestoreAsset,
  deleteAssetForever,
  emptyAssetTrash,
  loadTrashedAsset,
  restoreAsset,
  trashAsset,
} from '../services/assetTrash';
import { recordAudit, target } from '../services/audit';
import { notTrashed } from '../services/entries';
import { getStore } from '../services/storage';
import { emitEvent } from '../services/webhooks';

const assetEventData = (a: AssetDoc) => ({
  assetId: a._id.toHexString(),
  filename: a.filename,
  kind: a.kind,
  contentType: a.contentType,
  version: a.version,
});

// Mounted at /api/projects/:projectId/assets (after loadProject). Files are uploaded as
// the raw request body: Content-Type is the file's type, X-Filename its (URI-encoded) name.
const router = Router({ mergeParams: true });

const canRead = requireAnyPermission('entries.read', 'assets.upload');
const canUpload = requirePermission('assets.upload');
const rawBody = express.raw({ type: () => true, limit: ASSET_LIMITS.maxBytes });

const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  kind: z.enum(ASSET_KINDS).optional(),
  tag: z.string().trim().max(MAX_ASSET_TAG_LENGTH).optional(),
  folder: z.union([z.literal('none'), objectIdString]).optional(),   // a folder's id, or none: files in no folder
  limit: z.coerce.number().int().min(1).max(100).default(48),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// GET /assets?q=&kind=image&tag=hero — newest first (live assets only)
router.get('/', canRead, async (req: Request, res: Response) => {
  const query = listQuery.parse(req.query);
  const repos = forProject(req.project!._id);
  const tag = query.tag ? query.tag.normalize('NFC').toLowerCase() : undefined;
  const filter = {
    ...notTrashed,
    ...(query.kind && { kind: query.kind }),
    ...(tag && { tags: tag }),
    ...(query.folder === 'none' ? { folderId: null } : query.folder ? { folderId: query.folder } : {}),
    ...(query.q && { $or: [{ title: { $regex: escapeRegex(query.q), $options: 'i' } }, { filename: { $regex: escapeRegex(query.q), $options: 'i' } }] }),
  };
  const [items, total] = await Promise.all([
    repos.assets.find(filter).sort({ createdAt: -1, _id: -1 }).skip(query.offset).limit(query.limit).toArray(),
    repos.assets.countDocuments(filter),
  ]);
  res.json({ items: items.map(assetDto), total });
});

// ── Asset Trash (declared before /:id so "trash" is never parsed as an ObjectId) ──

// GET /assets/trash — trashed assets, newest deleted first
router.get('/trash', canRead, async (req: Request, res: Response) => {
  res.json(await assetTrashList(forProject(req.project!._id), req.access!, req.user!.id));
});

// DELETE /assets/trash — permanently delete all trashed assets (requires assets.delete.any)
router.delete('/trash', canRead, async (req: Request, res: Response) => {
  const deleted = await emptyAssetTrash(forProject(req.project!._id), req.access!, req.user!.id);
  res.json({ deleted });
});

// DELETE /assets/trash/:id — permanently delete one trashed asset (requires assets.delete.any)
router.delete('/trash/:id', canRead, async (req: Request<{ id: string }>, res: Response) => {
  if (!canDeleteAssetForever(req.access!)) {
    throw forbidden('Only people who may delete anyone’s files can delete one forever');
  }
  const repos = forProject(req.project!._id);
  const asset = await loadTrashedAsset(repos, parseId(req.params.id));
  await deleteAssetForever(asset, req.user!.id, 'deleted');
  res.status(204).send();
});

// The file named in the upload request, checked: an allowed type that matches the content.
async function readUpload(req: Request) {
  const data = fileBody(req);
  let decoded: string;
  try {
    decoded = decodeURIComponent(req.get('x-filename') ?? 'file');
  } catch {
    throw badRequest('X-Filename must be URI-encoded');
  }
  // eslint-disable-next-line no-control-regex -- control characters are what this removes
  const filename = decoded.replace(/[\u0000-\u001f\\/]+/g, '_').trim().slice(0, 200) || 'file';
  const type = assetTypeFor(req.get('content-type') ?? '', filename);
  if (!type) throw badRequest(`That kind of file can't be uploaded. Allowed: ${Object.values(ASSET_TYPES).map(t => t.ext).join(', ')}`);
  const dims = await inspectUpload(data, type);
  return { data, filename, type, ...dims };
}

const uploadQuery = z.object({ folder: objectIdString.optional() });

// POST /assets?folder= — upload a file, into a folder or none
router.post('/', canUpload, rawBody, async (req: Request, res: Response) => {
  const { folder } = parseBody(uploadQuery, req.query);
  const file = await readUpload(req);
  const repos = forProject(req.project!._id);
  if (folder && !(await repos.assetFolders.findOne({ _id: folder }))) throw badRequest('That folder doesn’t exist in this project');
  const now = new Date();
  const asset: AssetDoc = {
    _id: new ObjectId(), projectId: req.project!._id, filename: file.filename,
    title: file.filename.replace(/\.[^.]+$/, ''), alt: '', contentType: file.type, kind: ASSET_TYPES[file.type]!.kind, size: file.data.length,
    ...(file.width && { width: file.width, height: file.height }),
    version: 1, variants: [], folderId: folder ?? null, createdBy: req.user!.id, updatedBy: req.user!.id, createdAt: now, updatedAt: now,
  };
  await getStore().put(originalKey(asset), file.data, file.type);
  await withTransaction(async session => {
    if (folder) await claimFolder(repos, folder, session);
    await repos.assets.insertOne(asset, { session });
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'asset.uploaded', target: target('asset', asset._id), details: { filename: asset.filename } }, session);
  });
  await emitEvent(req.project!._id, 'asset.uploaded', assetEventData(asset));
  res.status(201).json(assetDto(asset));
});

const moveBody = z.object({
  assetIds: z.array(objectIdString).min(1).max(100),
  folderId: objectIdString.nullable(),          // null: out of any folder
});

// POST /assets/move { assetIds, folderId } — into a folder, or out of their folder
router.post('/move', canUpload, async (req: Request, res: Response) => {
  const body = parseBody(moveBody, req.body);
  const repos = forProject(req.project!._id);
  const moved = await withTransaction(async session => {
    const folder = body.folderId ? await claimFolder(repos, body.folderId, session) : null;
    // In the order given, so the audit log lists them that way.
    const order = body.assetIds.map(String);
    const assets = (await repos.assets.find({ _id: { $in: body.assetIds }, ...notTrashed }, { session }).toArray())
      .sort((a, b) => order.indexOf(a._id.toHexString()) - order.indexOf(b._id.toHexString()));
    if (assets.length !== new Set(body.assetIds.map(String)).size) throw notFound('File not found');
    const fromIds = [...new Set(assets.flatMap(a => (a.folderId ? [a.folderId.toHexString()] : [])))].map(id => new ObjectId(id));
    const from = new Map((await repos.assetFolders.find({ _id: { $in: fromIds } }, { session }).toArray()).map(f => [f._id.toHexString(), f.name]));
    // Files already there aren't moved (nor audited).
    const into = folder?._id.toHexString() ?? null;
    const changing = assets.filter(a => (a.folderId?.toHexString() ?? null) !== into);
    if (changing.length) {
      await repos.assets.updateMany({ _id: { $in: changing.map(a => a._id) } }, { $set: { folderId: folder?._id ?? null, updatedBy: req.user!.id, updatedAt: new Date() } }, { session });
    }
    for (const a of changing) {
      await recordAudit({
        projectId: req.project!._id, actorId: req.user!.id, action: 'asset.moved', target: target('asset', a._id),
        details: { filename: a.filename, from: a.folderId ? from.get(a.folderId.toHexString()) ?? null : null, to: folder?.name ?? null },
      }, session);
    }
    return changing.length;
  });
  res.json({ moved });
});

async function loadAsset(req: Request<{ id: string }>) {
  const a = await forProject(req.project!._id).assets.findOne({ _id: parseId(req.params.id), ...notTrashed });
  if (!a) throw notFound('File not found');
  return a;
}

// POST /assets/:id/restore — restore a trashed asset
router.post('/:id/restore', canRead, async (req: Request<{ id: string }>, res: Response) => {
  const repos = forProject(req.project!._id);
  const asset = await loadTrashedAsset(repos, parseId(req.params.id));
  if (!canTrashOrRestoreAsset(asset, req.access!, req.user!.id)) {
    throw forbidden('You can’t restore this file');
  }
  const restored = await restoreAsset(asset, req.user!.id);
  res.json(assetDto(restored));
});

// GET /assets/:id — with where it's used
router.get('/:id', canRead, async (req: Request<{ id: string }>, res: Response) => {
  const a = await loadAsset(req);
  const repos = forProject(req.project!._id);
  const [entries, published] = await Promise.all([
    repos.entries.find({ assetIds: a._id, ...notTrashed }, { projection: { title: 1 } }).limit(20).toArray(),
    repos.published.countDocuments({ assetIds: a._id }),
  ]);
  res.json({ ...assetDto(a), usedBy: entries.map(e => ({ id: e._id.toHexString(), title: e.title })), publishedUses: published });
});

const updateBody = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  alt: z.string().trim().max(500).optional(),
  tags: z.array(z.string()).optional(),
  copyright: z.string().trim().max(MAX_ASSET_COPYRIGHT_LENGTH).optional(),
  credit: z.string().trim().max(MAX_ASSET_CREDIT_LENGTH).optional(),
  focalPoint: z.object({ x: z.number(), y: z.number() }).nullable().optional(),
});

const sameFocalPoint = (a?: FocalPoint, b?: FocalPoint | null) =>
  (!a && !b) || (!!a && !!b && a.x === b.x && a.y === b.y);

// PATCH /assets/:id — title, alt text, tags, copyright, credit, and focal point
router.patch('/:id', canUpload, async (req: Request<{ id: string }>, res: Response) => {
  const body = parseBody(updateBody, req.body);
  const a = await loadAsset(req);
  const set: Record<string, unknown> = { updatedBy: req.user!.id, updatedAt: new Date() };
  const unset: Record<string, ''> = {};

  if (body.title !== undefined) set.title = body.title;
  if (body.alt !== undefined) set.alt = body.alt;
  if (body.copyright !== undefined) set.copyright = body.copyright;
  if (body.credit !== undefined) set.credit = body.credit;
  if (body.tags !== undefined) {
    const problem = assetTagProblem(body.tags);
    if (problem) throw badRequest(problem);
    set.tags = normalizeAssetTags(body.tags);
  }
  let fpChanged = false;
  if (body.focalPoint !== undefined) {
    if (body.focalPoint !== null) {
      if (a.kind !== 'image') throw badRequest('Only images can have a focal point');
      const problem = focalPointProblem(body.focalPoint);
      if (problem) throw badRequest(problem);
      set.focalPoint = { x: body.focalPoint.x, y: body.focalPoint.y };
    } else {
      unset.focalPoint = '';
    }
    fpChanged = !sameFocalPoint(a.focalPoint, body.focalPoint);
    if (fpChanged) set.variants = [];
  }

  const repos = forProject(req.project!._id);
  const update = Object.keys(unset).length ? { $set: set, $unset: unset } : { $set: set };
  await repos.assets.updateOne({ _id: a._id }, update);
  if (fpChanged) await deleteAssetVariants(a);
  const updated = (await repos.assets.findOne({ _id: a._id }))!;
  await emitEvent(req.project!._id, 'asset.updated', assetEventData(updated));
  res.json(assetDto(updated));
});

const REPLACE_PROMPT: Record<AssetKind, string> = {
  image: 'Replace an image with another image',
  video: 'Replace a video with another video',
  audio: 'Replace an audio file with another audio file',
  document: 'Replace a document with another document',
};

// PUT /assets/:id/file — replace the file (same kind). Its URLs change with the version.
router.put('/:id/file', canUpload, rawBody, async (req: Request<{ id: string }>, res: Response) => {
  const a = await loadAsset(req);
  const file = await readUpload(req);
  if (ASSET_TYPES[file.type]!.kind !== a.kind) throw badRequest(REPLACE_PROMPT[a.kind]);
  const next = { ...a, version: a.version + 1 };
  await getStore().put(originalKey(next), file.data, file.type);
  const repos = forProject(req.project!._id);
  const result = await repos.assets.updateOne({ _id: a._id, version: a.version, ...notTrashed }, {
    $set: {
      filename: file.filename, contentType: file.type, size: file.data.length, variants: [], updatedBy: req.user!.id, updatedAt: new Date(),
      ...(file.width ? { width: file.width, height: file.height } : {}),
    },
    $inc: { version: 1 },
  });
  if (result.matchedCount === 0) throw new HttpError(409, 'The file was replaced by someone else just now');
  await deleteAssetFiles(a);
  await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'asset.replaced', target: target('asset', a._id), details: { filename: file.filename } });
  const updated = (await repos.assets.findOne({ _id: a._id }))!;
  await emitEvent(req.project!._id, 'asset.updated', assetEventData(updated));
  res.json(assetDto(updated));
});

// DELETE /assets/:id — soft-delete into Asset Trash (not while published content uses it).
// Uploaders can delete their own.
router.delete('/:id', canRead, async (req: Request<{ id: string }>, res: Response) => {
  const a = await loadAsset(req);
  if (!canTrashOrRestoreAsset(a, req.access!, req.user!.id)) throw forbidden('You can’t delete this file');
  await trashAsset(a, req.user!.id);
  await emitEvent(req.project!._id, 'asset.deleted', assetEventData(a));
  res.status(204).send();
});

// GET /assets/:id/file?w=&h=&fit=&format=&q=&fp= — the file, or a transformed image
router.get('/:id/file', canRead, async (req: Request<{ id: string }>, res: Response) => {
  const a = await loadAsset(req);
  const t = parseTransform(req.query as Record<string, unknown>);
  if ('error' in t) throw badRequest(t.error);
  const { data, contentType } = await assetFile(forProject(req.project!._id), a, t.transform);
  res.set(fileHeaders(a, contentType, data, false)).send(data);
});

export default router;

// Public, signed asset URLs (/v1/assets/:id/:version/:sig/:filename), for websites showing
// published content. No session or token: the signature is the permission.
export const publicAssets = Router();

publicAssets.use(publicAssetRateLimit);

publicAssets.get('/:id/:version/:sig/:filename', async (req: Request<{ id: string; version: string; sig: string }>, res: Response) => {
  const version = Number(req.params.version);
  if (!Number.isInteger(version) || !validSignature(req.params.id, version, req.params.sig)) throw notFound('Asset not found');
  const a = await collections().assets.findOne({ _id: parseId(req.params.id, 'Asset'), version, ...notTrashed });
  if (!a) throw notFound('Asset not found');
  const t = parseTransform(req.query as Record<string, unknown>);
  if ('error' in t) throw badRequest(t.error);
  const { data, contentType } = await assetFile(forProject(a.projectId), a, t.transform);
  res.set({ ...fileHeaders(a, contentType, data, true), 'Access-Control-Allow-Origin': '*' }).send(data);
});
