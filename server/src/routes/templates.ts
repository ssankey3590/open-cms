import express, { Router, type Request, type Response } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { MARKDOWN_LIMITS, MARKDOWN_TYPE, UID_PATTERN, markdownStarter } from '@opencms/shared';
import { withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { DocumentTemplateDoc } from '../db/schema';
import { badRequest, notFound, stale } from '../http/errors';
import { parseBody, parseId } from '../http/validate';
import { requireAnyPermission, requirePermission } from '../middleware/access';
import { recordAudit, target } from '../services/audit';
import { DEFAULT_TEMPLATE_NAME, checkTemplate, defaultTemplateFor, templateDto } from '../services/documents';
import { DOCX_LIMITS, DOCX_TYPE, inspectDocx, starterDocx } from '../services/docxTemplates';
import { inspectMarkdown } from '../services/markdownTemplates';
import { getStore } from '../services/storage';
import { loadContentTypeContext, type ContentTypeContext } from '../services/entries';

// Mounted at /api/projects/:projectId/templates (after loadProject).
const router = Router({ mergeParams: true });

// Anyone who can read entries can pick a template to export with.
const canRead = requireAnyPermission('entries.read', 'templates.manage');
const canManage = requirePermission('templates.manage');

const contentTypeQuery = z.object({ contentType: z.string().regex(UID_PATTERN).optional() });

async function contextFor(req: Request, uid: string): Promise<ContentTypeContext> {
  const ctx = await loadContentTypeContext(forProject(req.project!._id), uid);
  if (!ctx) throw notFound('Content type not found');
  return ctx;
}

// GET /templates?contentType=uid — summaries, by content type and name
router.get('/', canRead, async (req: Request, res: Response) => {
  const { contentType } = contentTypeQuery.parse(req.query);
  const list = await forProject(req.project!._id).templates
    .find(contentType ? { contentTypeUid: contentType } : {}, { projection: { layout: 0, 'docx.tags': 0, 'markdown.text': 0, 'markdown.tags': 0 } })
    .sort({ contentTypeUid: 1, name: 1 })
    .toArray();
  res.json(list.map(t => ({ id: t._id.toHexString(), name: t.name, kind: t.kind ?? 'blocks', contentTypeUid: t.contentTypeUid, version: t.version, updatedAt: t.updatedAt })));
});

// GET /templates/default?contentType=uid — the template generated from the schema
router.get('/default', canRead, async (req: Request, res: Response) => {
  const { contentType } = contentTypeQuery.parse(req.query);
  if (!contentType) throw notFound('Content type not found');
  const ctx = await contextFor(req, contentType);
  res.json({ id: null, name: DEFAULT_TEMPLATE_NAME, contentTypeUid: ctx.doc.uid, ...defaultTemplateFor(ctx), version: 0, warnings: [] });
});

const name = z.string().trim().min(1).max(120);

// ── Word and Markdown templates ──────────────────────────────────────────────

// Uploads are the raw request body (like assets), the name and content type in the query.
// A Word template's file goes to the file store; a Markdown template's text is kept in
// the template.
const rawBody = express.raw({ type: () => true, limit: DOCX_LIMITS.maxBytes });
const rawMarkdown = express.raw({ type: () => true, limit: MARKDOWN_LIMITS.maxBytes });
const fileQuery = z.object({ contentType: z.string().regex(UID_PATTERN), name });
const versionQuery = z.object({ version: z.coerce.number().int().positive() });
const starterQuery = z.object({ contentType: z.string().regex(UID_PATTERN).optional(), format: z.enum(['docx', 'md']).default('docx') });

const fileKey = (projectId: ObjectId, id: ObjectId, version: number) => `projects/${projectId.toHexString()}/templates/${id.toHexString()}/v${version}.docx`;
const asciiName = (s: string) => s.replace(/[^\x20-\x7e]|"/g, '_');
const sendFile = (res: Response, file: Buffer, filename: string, type: string) => {
  res.set({
    'Content-Type': type,
    'Content-Disposition': `attachment; filename="${asciiName(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  }).send(file);
};

// The uploaded file and its name.
function uploadedFile(req: Request, fallback: string) {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw badRequest(`Send the ${fallback.slice(fallback.lastIndexOf('.'))} file as the request body`);
  let filename: string;
  try {
    filename = decodeURIComponent(req.get('x-filename') ?? fallback);
  } catch {
    throw badRequest('X-Filename must be URI-encoded');
  }
  // eslint-disable-next-line no-control-regex -- control characters are what this removes
  filename = filename.replace(/[\u0000-\u001f\\/]+/g, '_').trim().slice(0, 200) || fallback;
  return { file: req.body as Buffer, filename };
}

function uploaded(req: Request) {
  const { file, filename } = uploadedFile(req, 'template.docx');
  return { file, filename, tags: inspectDocx(file) };
}

function uploadedMarkdown(req: Request): NonNullable<DocumentTemplateDoc['markdown']> {
  const { file, filename } = uploadedFile(req, 'template.md');
  return { ...inspectMarkdown(file), filename, size: file.length };
}

// GET /templates/starter?contentType=uid[&format=md] — a .docx (or .md) with every
// placeholder of the content type
router.get('/starter', canRead, async (req: Request, res: Response) => {
  const { contentType, format } = starterQuery.parse(req.query);
  if (!contentType) throw notFound('Content type not found');
  const ctx = await contextFor(req, contentType);
  if (format === 'md') {
    sendFile(res, Buffer.from(markdownStarter(ctx.doc.title, ctx.resolved), 'utf8'), `${ctx.doc.title} template.md`, MARKDOWN_TYPE);
    return;
  }
  sendFile(res, await starterDocx(ctx.doc.title, ctx.resolved), `${ctx.doc.title} template.docx`, DOCX_TYPE);
});

// POST /templates/markdown?contentType=uid&name=… — a Markdown template, uploaded
router.post('/markdown', canManage, rawMarkdown, async (req: Request, res: Response) => {
  const query = fileQuery.parse(req.query);
  const repos = forProject(req.project!._id);
  const ctx = await contextFor(req, query.contentType);
  const markdown = uploadedMarkdown(req);

  const now = new Date();
  const { theme, page } = defaultTemplateFor(ctx);   // unused by Markdown templates, kept for the shape
  const doc: DocumentTemplateDoc = {
    _id: new ObjectId(), projectId: req.project!._id, contentTypeUid: ctx.doc.uid, name: query.name, kind: 'markdown',
    markdown, layout: [], theme, page, version: 1, createdBy: req.user!.id, updatedBy: req.user!.id, createdAt: now, updatedAt: now,
  };
  await withTransaction(async session => {
    await repos.templates.insertOne(doc, { session });   // duplicate name → 409
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'template.created', target: target('template', doc._id), details: { name: doc.name, contentType: doc.contentTypeUid, kind: 'markdown' } }, session);
  });
  res.status(201).json(templateDto(doc, ctx.resolved));
});

// POST /templates/docx?contentType=uid&name=… — a Word template, uploaded
router.post('/docx', canManage, rawBody, async (req: Request, res: Response) => {
  const query = fileQuery.parse(req.query);
  const repos = forProject(req.project!._id);
  const ctx = await contextFor(req, query.contentType);
  const upload = uploaded(req);

  const now = new Date();
  const id = new ObjectId();
  const objectKey = fileKey(req.project!._id, id, 1);
  const { theme, page } = defaultTemplateFor(ctx);   // unused by Word templates, kept for the shape
  const doc: DocumentTemplateDoc = {
    _id: id, projectId: req.project!._id, contentTypeUid: ctx.doc.uid, name: query.name, kind: 'docx',
    docx: { objectKey, filename: upload.filename, size: upload.file.length, tags: upload.tags }, layout: [], theme, page, version: 1,
    createdBy: req.user!.id, updatedBy: req.user!.id, createdAt: now, updatedAt: now,
  };
  await getStore().put(objectKey, upload.file, DOCX_TYPE);
  try {
    await withTransaction(async session => {
      await repos.templates.insertOne(doc, { session });   // duplicate name → 409
      await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'template.created', target: target('template', id), details: { name: doc.name, contentType: doc.contentTypeUid, kind: 'docx' } }, session);
    });
  } catch (err) {
    await getStore().delete(objectKey).catch(() => {});
    throw err;
  }
  res.status(201).json(templateDto(doc, ctx.resolved));
});

// PUT /templates/:id/file?version=n — replaces a Word or Markdown template's file
router.put('/:id/file', canManage, rawBody, async (req: Request<{ id: string }>, res: Response) => {
  const { version } = versionQuery.parse(req.query);
  const repos = forProject(req.project!._id);
  const current = await repos.templates.findOne({ _id: parseId(req.params.id) });
  if (!current) throw notFound('Template not found');
  if (current.kind !== 'docx' && current.kind !== 'markdown') throw badRequest('Only Word and Markdown templates have a file');
  const staleTemplate = () => stale('This template was changed by someone else. Reload and try again.');
  if (current.version !== version) throw staleTemplate();
  const ctx = await contextFor(req, current.contentTypeUid);

  if (current.kind === 'markdown') {
    const markdown = uploadedMarkdown(req);
    await withTransaction(async session => {
      const result = await repos.templates.updateOne(
        { _id: current._id, version },
        { $set: { markdown, updatedBy: req.user!.id, updatedAt: new Date() }, $inc: { version: 1 } },
        { session },
      );
      if (result.matchedCount === 0) throw staleTemplate();
      await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'template.updated', target: target('template', current._id), details: { name: current.name, contentType: current.contentTypeUid, file: markdown.filename } }, session);
    });
    res.json(templateDto((await repos.templates.findOne({ _id: current._id }))!, ctx.resolved));
    return;
  }

  const upload = uploaded(req);

  const objectKey = fileKey(req.project!._id, current._id, version + 1);
  const docx = { objectKey, filename: upload.filename, size: upload.file.length, tags: upload.tags };
  await getStore().put(objectKey, upload.file, DOCX_TYPE);
  try {
    await withTransaction(async session => {
      const result = await repos.templates.updateOne(
        { _id: current._id, version },
        { $set: { docx, updatedBy: req.user!.id, updatedAt: new Date() }, $inc: { version: 1 } },
        { session },
      );
      if (result.matchedCount === 0) throw staleTemplate();
      await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'template.updated', target: target('template', current._id), details: { name: current.name, contentType: current.contentTypeUid, file: upload.filename } }, session);
    });
  } catch (err) {
    await getStore().delete(objectKey).catch(() => {});
    throw err;
  }
  await getStore().delete(current.docx!.objectKey).catch(() => {});
  res.json(templateDto((await repos.templates.findOne({ _id: current._id }))!, ctx.resolved));
});

// GET /templates/:id/file — a Word or Markdown template's file, to edit it
router.get('/:id/file', canRead, async (req: Request<{ id: string }>, res: Response) => {
  const t = await forProject(req.project!._id).templates.findOne({ _id: parseId(req.params.id) });
  if (t?.markdown) return void sendFile(res, Buffer.from(t.markdown.text, 'utf8'), t.markdown.filename, MARKDOWN_TYPE);
  if (!t?.docx) throw notFound('Template not found');
  sendFile(res, await getStore().get(t.docx.objectKey), t.docx.filename, DOCX_TYPE);
});

const createBody = z.object({
  contentType: z.string().regex(UID_PATTERN),
  name,
  // Start from a copy of another template of the same content type (default: the generated one).
  copyFrom: z.string().optional(),
});

// POST /templates
router.post('/', canManage, async (req: Request, res: Response) => {
  const body = parseBody(createBody, req.body);
  const repos = forProject(req.project!._id);
  const ctx = await contextFor(req, body.contentType);

  let source = defaultTemplateFor(ctx);
  if (body.copyFrom) {
    const from = await repos.templates.findOne({ _id: parseId(body.copyFrom), contentTypeUid: ctx.doc.uid });
    if (!from) throw notFound('Template to copy not found');
    if (from.kind === 'docx' || from.kind === 'markdown') {
      throw badRequest(`To copy a ${from.kind === 'docx' ? 'Word' : 'Markdown'} template, download its file and upload it again`);
    }
    source = { layout: from.layout, theme: from.theme, page: from.page };
  }

  const now = new Date();
  const doc: DocumentTemplateDoc = {
    _id: new ObjectId(), projectId: req.project!._id, contentTypeUid: ctx.doc.uid, name: body.name, ...source, version: 1,
    createdBy: req.user!.id, updatedBy: req.user!.id, createdAt: now, updatedAt: now,
  };
  await withTransaction(async session => {
    await repos.templates.insertOne(doc, { session });   // duplicate name → 409
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'template.created', target: target('template', doc._id), details: { name: doc.name, contentType: doc.contentTypeUid } }, session);
  });
  res.status(201).json(templateDto(doc, ctx.resolved));
});

// GET /templates/:id — with warnings about paths that don't match the content type
router.get('/:id', canRead, async (req: Request<{ id: string }>, res: Response) => {
  const t = await forProject(req.project!._id).templates.findOne({ _id: parseId(req.params.id) });
  if (!t) throw notFound('Template not found');
  const ctx = await loadContentTypeContext(forProject(req.project!._id), t.contentTypeUid);
  res.json(templateDto(t, ctx?.resolved ?? null));
});

const updateBody = z.object({
  name,
  // Block templates; a Word or Markdown template only takes a new name (its file: PUT /:id/file).
  layout: z.unknown().optional(),
  theme: z.unknown().optional(),
  page: z.unknown().optional(),
  version: z.number().int().positive(),   // stale → 409
});

// PUT /templates/:id
router.put('/:id', canManage, async (req: Request<{ id: string }>, res: Response) => {
  const body = parseBody(updateBody, req.body);
  const repos = forProject(req.project!._id);
  const current = await repos.templates.findOne({ _id: parseId(req.params.id) });
  if (!current) throw notFound('Template not found');

  const ctx = await contextFor(req, current.contentTypeUid);
  const def = current.kind === 'docx' || current.kind === 'markdown' ? {} : checkTemplate({ layout: body.layout, theme: body.theme, page: body.page }, ctx.resolved);
  const staleTemplate = () => stale('This template was changed by someone else. Reload and try again.');
  if (current.version !== body.version) throw staleTemplate();

  await withTransaction(async session => {
    const result = await repos.templates.updateOne(
      { _id: current._id, version: body.version },
      { $set: { name: body.name, ...def, updatedBy: req.user!.id, updatedAt: new Date() }, $inc: { version: 1 } },
      { session },
    );
    if (result.matchedCount === 0) throw staleTemplate();
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'template.updated', target: target('template', current._id), details: { name: body.name, contentType: current.contentTypeUid } }, session);
  });
  res.json(templateDto((await repos.templates.findOne({ _id: current._id }))!, ctx.resolved));
});

// DELETE /templates/:id — earlier exports keep their files
router.delete('/:id', canManage, async (req: Request<{ id: string }>, res: Response) => {
  const repos = forProject(req.project!._id);
  const t = await repos.templates.findOne({ _id: parseId(req.params.id) });
  if (!t) throw notFound('Template not found');
  await withTransaction(async session => {
    await repos.templates.deleteOne({ _id: t._id }, { session });
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'template.deleted', target: target('template', t._id), details: { name: t.name, contentType: t.contentTypeUid } }, session);
  });
  if (t.docx) await getStore().delete(t.docx.objectKey).catch(() => {});
  res.status(204).send();
});

export default router;

