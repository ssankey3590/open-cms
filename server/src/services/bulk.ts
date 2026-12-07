// Bulk actions (docs/design.md §4, "Bulk actions"): POST /entries/bulk does one thing to up
// to BULK_LIMIT entries. Each entry runs on its own, one after another, through the same
// service and rights check as the single-entry route (each in its own transaction, with its
// own audit record, marked `bulk`, and webhooks), so one entry that can't be done is skipped
// with its reason and the rest still are.
import type { ObjectId } from 'mongodb';
import { scheduleTimeProblem, type BulkAction, type BulkResult, type WorkflowStage } from '@opencms/shared';
import { forProject } from '../db/projectScope';
import type { EntryDoc } from '../db/schema';
import { HttpError, badRequest, errorCode, readableReason } from '../http/errors';
import type { ProjectAccess } from './access';
import { loadEntry } from './entries';
import { checkEnvironments, publishAs, unpublishAs } from './publishing';
import { scheduleAction } from './scheduling';
import { Notifier } from './notifications';
import { deleteForeverAs, loadTrashedEntry, restoreAs, trashAs } from './trash';
import { moveEntry } from './workflow';

export interface BulkInput {
  action: BulkAction;
  entryIds: ObjectId[];
  environments?: string[] | undefined;
  at?: Date | undefined;
  to?: WorkflowStage | undefined;
}

const bulk = { bulk: true };

export async function runBulk(projectId: ObjectId, access: ProjectAccess, userId: ObjectId, input: BulkInput): Promise<BulkResult[]> {
  const repos = forProject(projectId);
  // What's wrong with the request as a whole is a 400 before any entry is touched.
  const environments = input.environments ? await checkEnvironments(repos, input.environments) : [];
  if (input.at) {
    const problem = scheduleTimeProblem(input.at);
    if (problem) throw badRequest(problem);
  }

  // One notification per person for the whole action, sent at the end.
  const notifier = new Notifier();
  const one = async (entry: EntryDoc) => {
    switch (input.action) {
      case 'publish':
      case 'unpublish':
        if (input.at) {
          for (const environment of environments) await scheduleAction(entry, access, userId, { action: input.action, environment, at: input.at });
        } else if (input.action === 'publish') {
          await publishAs(entry, access, userId, environments, bulk);
        } else {
          await unpublishAs(entry, access, userId, environments, { ...bulk, strict: true });
        }
        return;
      case 'workflow': await moveEntry(entry, access, userId, { to: input.to!, ...bulk, notifier }); return;
      case 'trash': await trashAs(entry, access, userId, bulk); return;
      case 'restore': await restoreAs(entry, access, userId, bulk); return;
      case 'delete_forever': await deleteForeverAs(entry, access, userId, bulk); return;
    }
  };
  const inTrash = input.action === 'restore' || input.action === 'delete_forever';

  const results: BulkResult[] = [];
  const seen = new Set<string>();
  for (const id of input.entryIds) {
    const key = id.toHexString();
    if (seen.has(key)) continue;
    seen.add(key);
    let title = '';
    try {
      const entry = inTrash ? await loadTrashedEntry(repos, id) : await loadEntry(repos, id);
      title = entry.title;
      await one(entry);
      results.push({ id: key, title, ok: true });
    } catch (err) {
      if (!(err instanceof HttpError)) console.error('[bulk]', err);
      const error = err instanceof HttpError
        ? { code: errorCode(err), message: readableReason(err) }
        : { code: 'error', message: 'Something went wrong' };
      results.push({ id: key, title, ok: false, error });
    }
  }
  await notifier.flush();
  return results;
}
