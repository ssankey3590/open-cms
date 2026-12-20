import express, { Router, type Request, type Response } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { ASSET_LIMITS, ASSET_TYPES, assetTypeFor, parseTransform } from '@opencms/shared';
import { collections, withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { AssetDoc } from '../db/schema';
import { HttpError, badRequest, forbidden, notFound } from '../http/errors';
import { fileBody, objectIdString, parseBody, parseId } from '../http/validate';
import { requireAnyPermission, requirePermission } from '../middleware/access';
import { claimFolder } from '../services/assetFolders';
import { assetDto, assetFile, deleteAssetFiles, fileHeaders, inspectUpload, originalKey, validSignature } from '../services/assets';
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
  kind: z.enum(['image', 'document']).optional(),
  folder: z.union([z.literal('none'), objectIdString]).optional(),   // a folder's id, or none: files in no folder
  limit: z.coerce.number().int().min(1).max(100).default(48),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// GET /assets?q=&kind=image — newest first
router.get('/', canRead, async (req: Request, res: Response) => {
  const query = listQuery.parse(req.query);
  const repos = forProject(req.project!._id);
  const filter = {
    ...(query.kind && { kind: query.kind }),
    ...(query.folder === 'none' ? { folderId: null } : query.folder ? { folderId: query.folder } : {}),
    ...(query.q && { $or: [{ title: { $regex: escapeRegex(query.q), $options: 'i' } }, { filename: { $regex: escapeRegex(query.q), $options: 'i' } }] }),
  };
  const [items, total] = await Promise.all([
    repos.assets.find(filter).sort({ createdAt: -1, _id: -1 }).skip(query.offset).limit(query.limit).toArray(),
    repos.assets.countDocuments(filter),
  ]);
  res.json({ items: items.map(assetDto), total });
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
    const assets = (await repos.assets.find({ _id: { $in: body.assetIds } }, { session }).toArray())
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
  const a = await forProject(req.project!._id).assets.findOne({ _id: parseId(req.params.id) });
  if (!a) throw notFound('File not found');
  return a;
}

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

const updateBody = z.object({ title: z.string().trim().min(1).max(200), alt: z.string().trim().max(500).default('') });

// PATCH /assets/:id — title and alt text
router.patch('/:id', canUpload, async (req: Request<{ id: string }>, res: Response) => {
  const body = parseBody(updateBody, req.body);
  const a = await loadAsset(req);
  const repos = forProject(req.project!._id);
  await repos.assets.updateOne({ _id: a._id }, { $set: { ...body, updatedBy: req.user!.id, updatedAt: new Date() } });
  const updated = (await repos.assets.findOne({ _id: a._id }))!;
  await emitEvent(req.project!._id, 'asset.updated', assetEventData(updated));
  res.json(assetDto(updated));
});

// PUT /assets/:id/file — replace the file (same kind). Its URLs change with the version.
router.put('/:id/file', canUpload, rawBody, async (req: Request<{ id: string }>, res: Response) => {
  const a = await loadAsset(req);
  const file = await readUpload(req);
  if (ASSET_TYPES[file.type]!.kind !== a.kind) throw badRequest(a.kind === 'image' ? 'Replace an image with another image' : 'Replace a document with another document');
  const next = { ...a, version: a.version + 1 };
  await getStore().put(originalKey(next), file.data, file.type);
  const repos = forProject(req.project!._id);
  const result = await repos.assets.updateOne({ _id: a._id, version: a.version }, {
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

// DELETE /assets/:id — not while published content uses it. Uploaders can delete their own.
router.delete('/:id', canRead, async (req: Request<{ id: string }>, res: Response) => {
  const a = await loadAsset(req);
  const perms = req.access!.permissions;
  if (!perms.has('assets.delete.any') && !(perms.has('assets.upload') && a.createdBy.equals(req.user!.id))) throw forbidden('You can’t delete this file');
  const repos = forProject(req.project!._id);
  const published = await repos.published.countDocuments({ assetIds: a._id });
  if (published) {
    throw new HttpError(409, `Published content uses this file (${published} published ${published === 1 ? 'entry' : 'entries'}). Change or unpublish it first.`, { code: 'asset_in_use', published });
  }
  await withTransaction(async session => {
    await repos.assets.deleteOne({ _id: a._id }, { session });
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'asset.deleted', target: target('asset', a._id), details: { filename: a.filename } }, session);
  });
  await deleteAssetFiles(a);
  await emitEvent(req.project!._id, 'asset.deleted', assetEventData(a));
  res.status(204).send();
});

// GET /assets/:id/file?w=&h=&fit=&format=&q= — the file, or a transformed image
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

publicAssets.get('/:id/:version/:sig/:filename', async (req: Request<{ id: string; version: string; sig: string }>, res: Response) => {
  const version = Number(req.params.version);
  if (!Number.isInteger(version) || !validSignature(req.params.id, version, req.params.sig)) throw notFound();
  const a = await collections().assets.findOne({ _id: parseId(req.params.id), version });
  if (!a) throw notFound();
  const t = parseTransform(req.query as Record<string, unknown>);
  if ('error' in t) throw badRequest(t.error);
  const { data, contentType } = await assetFile(forProject(a.projectId), a, t.transform);
  res.set({ ...fileHeaders(a, contentType, data, true), 'Access-Control-Allow-Origin': '*' }).send(data);
});