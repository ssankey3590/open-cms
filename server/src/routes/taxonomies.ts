import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { TAXONOMY_LIMITS, UID_PATTERN, toUid, validateTaxonomyTerms } from '@opencms/shared';
import { forProject } from '../db/projectScope';
import { HttpError, badRequest, conflict, notFound, stale } from '../http/errors';
import { parseBody } from '../http/validate';
import { requireAnyPermission, requirePermission } from '../middleware/access';
import { recordAudit, target } from '../services/audit';
import { parseUid } from '../services/schemas';
import { taxonomyDto, taxonomyUsedBy } from '../services/taxonomies';

// Mounted at /api/projects/:projectId/taxonomies (after loadProject).
const router = Router({ mergeParams: true });

const canRead = requireAnyPermission('entries.read', 'content_types.manage', 'global_fields.manage', 'reusable_blocks.manage', 'taxonomies.manage');
const canManage = requirePermission('taxonomies.manage');

const staleTaxonomy = () => stale('This taxonomy was changed by someone else. Reload and try again.');

function checkTerms(input: unknown) {
  const result = validateTaxonomyTerms(input);
  if (!result.terms) throw badRequest('Invalid taxonomy terms', { code: 'invalid_taxonomy', issues: result.issues });
  return result.terms;
}

// GET /taxonomies
router.get('/', canRead, async (req: Request, res: Response) => {
  const list = await forProject(req.project!._id).taxonomies.find().sort({ name: 1 }).toArray();
  res.json(list.map(taxonomyDto));
});

const createBody = z.object({
  name: z.string().trim().min(1).max(TAXONOMY_LIMITS.maxNameLength),
  uid: z.string().regex(UID_PATTERN, 'Use lowercase letters, numbers and underscores, starting with a letter').optional(),
  description: z.string().trim().max(TAXONOMY_LIMITS.maxDescriptionLength).default(''),
  terms: z.unknown().default([]),
});

// POST /taxonomies
router.post('/', canManage, async (req: Request, res: Response) => {
  const body = parseBody(createBody, req.body);
  const uid = body.uid ?? toUid(body.name);
  const terms = checkTerms(body.terms);
  const repos = forProject(req.project!._id);
  if (await repos.taxonomies.findOne({ uid })) throw conflict(`A taxonomy with uid "${uid}" already exists`);

  const now = new Date();
  await repos.taxonomies.insertOne({
    uid, name: body.name, description: body.description, terms, version: 1,
    createdBy: req.user!.id, updatedBy: req.user!.id, createdAt: now, updatedAt: now,
  });
  await recordAudit({
    projectId: req.project!._id, actorId: req.user!.id, action: 'taxonomy.created', target: target('taxonomy', uid),
    details: { name: body.name, termCount: terms.length },
  });
  res.status(201).json(taxonomyDto((await repos.taxonomies.findOne({ uid }))!));
});

// GET /taxonomies/:uid
router.get('/:uid', canRead, async (req: Request<{ uid: string }>, res: Response) => {
  const uid = parseUid(req.params.uid);
  const repos = forProject(req.project!._id);
  const doc = await repos.taxonomies.findOne({ uid });
  if (!doc) throw notFound('Taxonomy not found');
  res.json({ ...taxonomyDto(doc), usedBy: await taxonomyUsedBy(repos, uid) });
});

const updateBody = z.object({
  name: z.string().trim().min(1).max(TAXONOMY_LIMITS.maxNameLength),
  description: z.string().trim().max(TAXONOMY_LIMITS.maxDescriptionLength).default(''),
  terms: z.unknown(),
  version: z.number().int().positive(),
});

// PUT /taxonomies/:uid
router.put('/:uid', canManage, async (req: Request<{ uid: string }>, res: Response) => {
  const uid = parseUid(req.params.uid);
  const body = parseBody(updateBody, req.body);
  const terms = checkTerms(body.terms);
  const repos = forProject(req.project!._id);
  const current = await repos.taxonomies.findOne({ uid });
  if (!current) throw notFound('Taxonomy not found');
  if (current.version !== body.version) throw staleTaxonomy();

  const result = await repos.taxonomies.updateOne(
    { uid, version: body.version },
    { $set: { name: body.name, description: body.description, terms, updatedBy: req.user!.id, updatedAt: new Date() }, $inc: { version: 1 } },
  );
  if (result.matchedCount === 0) throw staleTaxonomy();
  await recordAudit({
    projectId: req.project!._id, actorId: req.user!.id, action: 'taxonomy.updated', target: target('taxonomy', uid),
    details: { name: body.name, version: body.version + 1, termCount: terms.length },
  });
  const updated = await repos.taxonomies.findOne({ uid });
  res.json({ ...taxonomyDto(updated!), usedBy: await taxonomyUsedBy(repos, uid) });
});

// DELETE /taxonomies/:uid — refused while any content type, global field or reusable block uses it.
router.delete('/:uid', canManage, async (req: Request<{ uid: string }>, res: Response) => {
  const uid = parseUid(req.params.uid);
  const repos = forProject(req.project!._id);
  const doc = await repos.taxonomies.findOne({ uid });
  if (!doc) throw notFound('Taxonomy not found');

  const used = await taxonomyUsedBy(repos, uid);
  const names = [...used.contentTypes, ...used.globalFields, ...used.reusableBlocks].map(x => x.title);
  if (names.length) {
    throw new HttpError(409, `Used by ${names.join(', ')}. Remove taxonomy fields using it first.`, { code: 'taxonomy_in_use', usedBy: used });
  }
  await repos.taxonomies.deleteOne({ uid });
  await recordAudit({
    projectId: req.project!._id, actorId: req.user!.id, action: 'taxonomy.deleted', target: target('taxonomy', uid),
    details: { name: doc.name },
  });
  res.status(204).send();
});

export default router;
