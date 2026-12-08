// Moving an entry through review (packages/shared/src/workflow.ts has the rules): one entry
// from POST /entries/:id/workflow, or each one of a bulk action (services/bulk.ts), with the
// same checks, history, audit and webhook either way.
import type { ObjectId } from 'mongodb';
import { findTransition, type WorkflowStage } from '@opencms/shared';
import { withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { EntryDoc } from '../db/schema';
import { HttpError, badRequest, forbidden } from '../http/errors';
import { entryPermissions, type ProjectAccess } from './access';
import { recordAudit, target } from './audit';
import { checkReferences, loadContentTypeContext, recordEntryVersion, staleEntry, validateFields } from './entries';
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
  const transition = findTransition(entry.workflowStage, opts.to);
  if (!transition) throw badRequest(`An entry can't move from ${entry.workflowStage} to ${opts.to}`, { code: 'invalid_move' });
  if (!transition.allowed(entryPermissions(access, entry.contentTypeUid), entry.createdBy.equals(userId))) {
    throw forbidden(REFUSALS[`${transition.from}→${transition.to}`]);
  }
  const version = opts.version ?? entry.version;
  if (entry.version !== version) throw staleEntry();

  if (transition.requiresValid) {
    const ctx = await loadContentTypeContext(repos, entry.contentTypeUid);
    if (!ctx) throw new HttpError(400, 'The entry’s content type no longer exists');
    validateFields(ctx, entry.fields, false);
    await checkReferences(repos, ctx, entry.fields, { full: true });
  }

  const next: EntryDoc = { ...entry, workflowStage: opts.to, version: entry.version + 1, updatedBy: userId, updatedAt: new Date() };
  const comment = opts.comment || undefined;
  const change = { from: entry.workflowStage, to: opts.to };

  await withTransaction(async session => {
    const result = await repos.entries.updateOne(
      { _id: entry._id, version },
      { $set: { workflowStage: next.workflowStage, updatedBy: userId, updatedAt: next.updatedAt }, $inc: { version: 1 } },
      { session },
    );
    if (result.matchedCount === 0) throw staleEntry();
    await recordEntryVersion(repos, next, 'workflow', userId, session, { transition: change, ...(comment && { comment }) });
    await recordAudit({
      projectId: entry.projectId, actorId: userId, action: 'entry.workflow_changed', target: target('entry', entry._id),
      details: { title: next.title, contentType: next.contentTypeUid, ...change, ...(comment && { comment }), ...(opts.bulk && { bulk: true }) },
    }, session);
  });
  await emitEvent(entry.projectId, 'entry.workflow_changed', {
    entry: { id: next._id.toHexString(), contentType: next.contentTypeUid, title: next.title, version: next.version },
    ...change,
  });
  const notifier = opts.notifier ?? new Notifier();
  await notifyWorkflow(notifier, next, change.from, change.to, userId);
  if (!opts.notifier) await notifier.flush();
  return next;
}
