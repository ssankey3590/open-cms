// A project's own workflow stages (docs/design.md §4 "Workflow stages"; the moves between them
// are in shared/workflow.ts). Mounted at /api/projects/:projectId/workflow, after loadProject:
// every member sees them, owners (roles.manage) change them.
import { Router, type Request, type Response } from 'express';
import type { Filter } from 'mongodb';
import { z } from 'zod';
import {
  MAX_WORKFLOW_STAGES, PROJECT_ROLES, cleanStageRoles, newStageKey, roleName, stageLabel, workflowOrder, workflowStagesProblem,
  type CustomStage, type CustomStageKey, type MemberRole,
} from '@opencms/shared';
import { collections, withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { ProjectDoc } from '../db/schema';
import { HttpError, badRequest } from '../http/errors';
import { parseBody } from '../http/validate';
import { requirePermission } from '../middleware/access';
import { recordAudit, target } from '../services/audit';
import { notTrashed } from '../services/entries';

const router = Router({ mergeParams: true });

// How many live entries are in each stage.
async function stageCounts(projectId: ProjectDoc['_id']): Promise<Map<string, number>> {
  const rows = await forProject(projectId).entries
    .aggregate<{ _id: string; n: number }>([{ $match: { ...notTrashed } }, { $group: { _id: '$workflowStage', n: { $sum: 1 } } }])
    .toArray();
  return new Map(rows.map(r => [r._id, r.n]));
}

async function workflowResponse(p: ProjectDoc, canManage: boolean) {
  const stages = p.workflowStages ?? [];
  const counts = await stageCounts(p._id);
  const names = (roles: MemberRole[]) => roles.map(r => roleName(r, p));
  return {
    version: p.workflowVersion ?? 0,
    maxStages: MAX_WORKFLOW_STAGES,
    canManage,
    stages: stages.map(s => ({ ...s, enterNames: names(s.enter), leaveNames: names(s.leave), entries: counts.get(s.key) ?? 0 })),
    // Every stage in the order entries go through them.
    workflow: workflowOrder(stages).map(stage => ({ stage, name: stageLabel(stage, stages), entries: counts.get(stage) ?? 0 })),
  };
}

// GET /workflow
router.get('/', async (req: Request, res: Response) => {
  res.json(await workflowResponse(req.project!, req.access!.permissions.has('roles.manage')));
});

const stagesBody = z.object({
  // In order. An existing stage keeps its key (so its entries stay in it); a new one has none.
  stages: z.array(z.object({
    key: z.string().max(80).optional(),
    name: z.string().max(200),
    enter: z.array(z.string().max(80)).max(50),
    leave: z.array(z.string().max(80)).max(50),
  })).max(50),
  version: z.number().int().nonnegative(),   // the version the editor started from; stale → 409
});

// Matches a project whose stages are at `version` (projects from before have no version).
const atVersion = (version: number): Filter<ProjectDoc> => (version === 0 ? { $or: [{ workflowVersion: 0 }, { workflowVersion: { $exists: false } }] } : { workflowVersion: version });

// PUT /workflow { stages, version } — the whole list. A stage left out is removed, which
// isn't possible while entries are in it (409 stage_in_use).
router.put('/', requirePermission('roles.manage'), async (req: Request, res: Response) => {
  const body = parseBody(stagesBody, req.body);
  const p = req.project!;
  const before = p.workflowStages ?? [];
  const roles = [...PROJECT_ROLES, ...(p.customRoles ?? []).map(r => r.key)] as string[];
  const problem = workflowStagesProblem(body.stages, roles);
  if (problem) throw badRequest(problem);

  const keys = before.map(s => s.key as string);
  const stages: CustomStage[] = body.stages.map(s => {
    if (s.key !== undefined && !keys.includes(s.key)) throw badRequest(`Unknown stage: ${s.key}`);
    const key = (s.key ?? newStageKey(s.name, keys)) as CustomStageKey;
    if (!s.key) keys.push(key);
    // workflowStagesProblem has checked every role is one of the project's.
    return { key, name: s.name.trim(), enter: cleanStageRoles(s.enter as MemberRole[]), leave: cleanStageRoles(s.leave as MemberRole[]) };
  });
  if (new Set(stages.map(s => s.key)).size !== stages.length) throw badRequest('A stage is listed twice');
  const removed = before.filter(s => !stages.some(n => n.key === s.key));

  let updated: ProjectDoc | null = null;
  await withTransaction(async session => {
    const counts = removed.length
      ? await forProject(p._id).entries.aggregate<{ _id: string; n: number }>([
        { $match: { ...notTrashed, workflowStage: { $in: removed.map(s => s.key) } } },
        { $group: { _id: '$workflowStage', n: { $sum: 1 } } },
      ], { session }).toArray()
      : [];
    if (counts.length) {
      const parts = counts.map(c => `${c.n} ${c.n === 1 ? 'entry is' : 'entries are'} in ${stageLabel(c._id, before)}`);
      throw new HttpError(409, `${parts.join(', ')}. Move them to another stage first.`, {
        code: 'stage_in_use', stages: counts.map(c => ({ stage: c._id, name: stageLabel(c._id, before), entries: c.n })),
      });
    }
    updated = await collections().projects.findOneAndUpdate(
      { _id: p._id, ...atVersion(body.version) },
      { $set: { workflowStages: stages, workflowVersion: body.version + 1 }, $currentDate: { updatedAt: true } },
      { returnDocument: 'after', session },
    );
    if (!updated) throw new HttpError(409, 'The workflow stages were changed by someone else. Reload and try again.', { code: 'stale_workflow' });
    await recordAudit({
      projectId: p._id, actorId: req.user!.id, action: 'workflow.changed', target: target('project', p._id),
      details: { from: before.map(s => s.name), to: stages.map(s => s.name) },
    }, session);
  });
  res.json(await workflowResponse(updated!, true));
});

export default router;
