import { Router, type Request, type Response } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { OUTPUT_FORMATS, OUTPUT_FORMAT_EXTENSIONS } from '@opencms/shared';
import { withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { ExportDoc } from '../db/schema';
import { HttpError, notFound } from '../http/errors';
import { parseBody, parseId } from '../http/validate';
import { requirePermission } from '../middleware/access';
import { recordAudit, target } from '../services/audit';
import { checkFormat, exportContentType, exportDto, templateForExport } from '../services/documents';
import { loadContentTypeContext, loadEntry, userNames } from '../services/entries';
import { enqueueJob } from '../services/jobs';
import { projectLocales, requireLocale } from '../services/locales';
import { getStore } from '../services/storage';

// Mounted on the project router (after loadProject): exports are requested for an
// entry and rendered by the job worker (services/documents.ts).
const router = Router({ mergeParams: true });

const canRead = requirePermission('entries.read');

// Unfinished exports one person may have at a time, so a loop can't swamp the renderer.
export const MAX_PENDING_EXPORTS = 5;

const createBody = z.object({
  format: z.enum(OUTPUT_FORMATS),
  locale: z.string().max(40).optional(),            // the project's default locale when left out
  templateId: z.string().nullable().default(null),   // null: the generated default template
});

// POST /entries/:entryId/exports
router.post('/entries/:entryId/exports', canRead, requirePermission('exports.create'), async (req: Request<{ entryId: string }>, res: Response) => {
  const body = parseBody(createBody, req.body);
  const repos = forProject(req.project!._id);
  const entry = await loadEntry(repos, parseId(req.params.entryId));
  const ctx = await loadContentTypeContext(repos, entry.contentTypeUid);
  if (!ctx) throw notFound('Content type not found');
  const template = await templateForExport(repos, ctx, body.templateId ? parseId(body.templateId) : null);
  if (!template) throw notFound('Template not found');
  checkFormat(template, body.format);

  const pending = await repos.exports.countDocuments({ createdBy: req.user!.id, status: { $in: ['queued', 'running'] } });
  if (pending >= MAX_PENDING_EXPORTS) throw new HttpError(429, 'Wait for your other exports to finish first.');

  const locale = body.locale ? requireLocale(req.project!, body.locale.toLowerCase()).code : undefined;
  const exp: ExportDoc = {
    _id: new ObjectId(), projectId: req.project!._id, entryId: entry._id, entryTitle: entry.title,
    templateId: body.templateId ? parseId(body.templateId) : null, templateName: template.name, format: body.format,
    status: 'queued', createdBy: req.user!.id, createdAt: new Date(),
    ...(locale && locale !== projectLocales(req.project!).defaultLocale && { locale }),
  };
  await withTransaction(async session => {
    await repos.exports.insertOne(exp, { session });
    await enqueueJob('export', { projectId: req.project!._id.toHexString(), exportId: exp._id.toHexString() }, session);
    await recordAudit({
      projectId: req.project!._id, actorId: req.user!.id, action: 'entry.exported', target: target('entry', entry._id),
      details: { title: entry.title, format: exp.format, template: exp.templateName },
    }, session);
  });
  res.status(202).json(exportDto(exp, await userNames([exp.createdBy])));
});

// GET /entries/:entryId/exports — the latest 20, newest first
router.get('/entries/:entryId/exports', canRead, async (req: Request<{ entryId: string }>, res: Response) => {
  const repos = forProject(req.project!._id);
  const entry = await loadEntry(repos, parseId(req.params.entryId));
  const list = await repos.exports.find({ entryId: entry._id }).sort({ createdAt: -1 }).limit(20).toArray();
  const names = await userNames(list.map(e => e.createdBy));
  res.json(list.map(e => exportDto(e, names)));
});

// GET /exports/:exportId
router.get('/exports/:exportId', canRead, async (req: Request<{ exportId: string }>, res: Response) => {
  const exp = await forProject(req.project!._id).exports.findOne({ _id: parseId(req.params.exportId) });
  if (!exp) throw notFound('Export not found');
  res.json(exportDto(exp, await userNames([exp.createdBy])));
});

// GET /exports/:exportId/download — the file, as an attachment
router.get('/exports/:exportId/download', canRead, async (req: Request<{ exportId: string }>, res: Response) => {
  const exp = await forProject(req.project!._id).exports.findOne({ _id: parseId(req.params.exportId) });
  if (!exp || exp.status !== 'done' || !exp.objectKey) throw notFound('Export not found');

  const file = await getStore().get(exp.objectKey);
  const filename = exp.filename ?? `document.${OUTPUT_FORMAT_EXTENSIONS[exp.format]}`;
  res.set({
    'Content-Type': exportContentType(exp),
    'Content-Length': String(file.length),
    // ASCII fallback plus the exact UTF-8 name (RFC 6266).
    'Content-Disposition': `attachment; filename="${filename.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(file);
});

export default router;
