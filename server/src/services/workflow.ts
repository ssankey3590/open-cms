// Moving an entry through review (packages/shared/src/workflow.ts has the rules): one entry
// from POST /entries/:id/workflow, or each one of a bulk action (services/bulk.ts), with the
// same checks, history, audit and webhook either way.
import type { ObjectId } from 'mongodb';
import { findTransition, stageLabel, type WorkflowStage } from '@opencms/shared';
import { collections, withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { EntryDoc } from '../db/schema';
import { HttpError, badRequest, forbidden } from '../http/errors';
import { entryPermissions, stageRole, type ProjectAccess } from './access';
import { recordAudit, target } from './audit';
import { checkReferences, loadContentTypeContext, recordEntryVersion, staleEntry, validateFields } from './entries';
import { checkTaxonomyTerms } from './taxonomies';
import { Notifier, notifyWorkflow } from './notifications';
import { emitEvent } from './webhooks';

const REFUSALS: Record<string, string> = {
  'draft→in_review': 'You can’t submit this entry for review',
  'in_review→approved': 'You can’t approve this entry',
  'in_review→draft': 'You can’t return this entry to draft',
  'approved→draft': 'You can’t reopen this entry',
};

export interface MoveOptions {
  to: WorkflowStage;
  version?: number;     // the version the caller saw (stale → 409); bulk actions take the current one
  comment?: string | undefined;
  bulk?: boolean;       // one of a bulk action, which the audit record says
  notifier?: Notifier;  // a bulk action's, which sends them all at the end; otherwise sent now
}

// Submitting for review and approving need the entry to pass full validation. Returns the
// entry as it is now.
export async function moveEntry(entry: EntryDoc, access: ProjectAccess, userId: ObjectId, opts: MoveOptions): Promise<EntryDoc> {
  const repos = forProject(entry.projectId);
  const label = (stage: WorkflowStage) => stageLabel(stage, access.stages);
  const transition = findTransition(entry.workflowStage, opts.to, access.stages);
  if (!transition) throw badRequest(`An entry can't move from ${label(entry.workflowStage)} to ${label(opts.to)}`, { code: 'invalid_move' });
  if (!transition.allowed(entryPermissions(access, entry.contentTypeUid), entry.createdBy.equals(userId), stageRole(access, entry.contentTypeUid))) {
    throw forbidden(REFUSALS[`${transition.from}→${transition.to}`] ?? `You can’t move this entry to ${label(opts.to)}`);
  }
  const version = opts.version ?? entry.version;
  if (entry.version !== version) throw staleEntry();
  const to = transition.to;   // the workflow's own stage key, not the request's

  if (transition.requiresValid) {
    const ctx = await loadContentTypeContext(repos, entry.contentTypeUid);
    if (!ctx) throw new HttpError(400, 'The entry’s content type no longer exists');
    validateFields(ctx, entry.fields, false);
    await checkReferences(repos, ctx, entry.fields, { full: true });
    await checkTaxonomyTerms(repos, ctx.resolved, entry.fields, { full: true });
  }

  const next: EntryDoc = { ...entry, workflowStage: to, version: entry.version + 1, updatedBy: userId, updatedAt: new Date() };
  const comment = opts.comment || undefined;
  const change = { from: entry.workflowStage, to };
  const names = { fromName: label(change.from), toName: label(change.to) };

  await withTransaction(async session => {
    // Into one of the project's own stages: as the stages were when this began. The write
    // makes a concurrent change of the stages (which might remove this one) conflict.
    if (to.startsWith('stage:')) {
      const fresh = await collections().projects.updateOne(
        { _id: entry.projectId, workflowVersion: access.workflowVersion, 'workflowStages.key': to },
        { $set: { lastStageMoveAt: new Date() } }, { session },
      );
      if (fresh.matchedCount === 0) throw new HttpError(409, 'The workflow stages were changed meanwhile. Reload and try again.', { code: 'stale_workflow' });
    }
    const result = await repos.entries.updateOne(
      { _id: entry._id, version },
      { $set: { workflowStage: next.workflowStage, updatedBy: userId, updatedAt: next.updatedAt }, $inc: { version: 1 } },
      { session },
    );
    if (result.matchedCount === 0) throw staleEntry();
    await recordEntryVersion(repos, next, 'workflow', userId, session, { transition: change, ...(comment && { comment }) });
    await recordAudit({
      projectId: entry.projectId, actorId: userId, action: 'entry.workflow_changed', target: target('entry', entry._id),
      details: { title: next.title, contentType: next.contentTypeUid, ...change, ...names, ...(comment && { comment }), ...(opts.bulk && { bulk: true }) },
    }, session);
  });
  await emitEvent(entry.projectId, 'entry.workflow_changed', {
    entry: { id: next._id.toHexString(), contentType: next.contentTypeUid, title: next.title, version: next.version },
    ...change,
  });
  const notifier = opts.notifier ?? new Notifier();
  await notifyWorkflow(notifier, next, change.from, change.to, userId, access.stages);
  if (!opts.notifier) await notifier.flush();
  return next;
}
