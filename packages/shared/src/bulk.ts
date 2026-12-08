// Bulk actions (docs/design.md §4, "Bulk actions"): one thing done to many entries at once,
// from the entries list's or the Trash's selection. Each entry is handled on its own with the
// same checks as doing it to that entry alone, so the results say, per entry, whether it was
// done and if not why.
import type { WorkflowStage } from './workflow';

export const BULK_ACTIONS = ['publish', 'unpublish', 'workflow', 'trash', 'restore', 'delete_forever'] as const;
export type BulkAction = (typeof BULK_ACTIONS)[number];

// The most entries one request can name.
export const BULK_LIMIT = 100;

export interface BulkResult {
  id: string;
  title: string;   // '' when the entry wasn't found
  ok: boolean;
  error?: { code: string; message: string };
}

export interface BulkRequest {
  action: BulkAction;
  environments?: readonly string[] | undefined;
  at?: string | undefined;
  to?: WorkflowStage | undefined;
}

// Null when the request has what its action needs (and nothing it doesn't).
export function bulkActionProblem(req: BulkRequest): string | null {
  const publishing = req.action === 'publish' || req.action === 'unpublish';
  if (publishing && !req.environments?.length) {
    return req.action === 'publish' ? 'Choose the environments to publish to' : 'Choose the environments to unpublish from';
  }
  if (!publishing && req.at !== undefined) return 'Only publishing and unpublishing can be scheduled';
  if (!publishing && req.environments !== undefined) return 'Only publishing and unpublishing go to environments';
  if (req.action === 'workflow' && !req.to) return 'Choose the stage to move the entries to';
  if (req.action !== 'workflow' && req.to !== undefined) return 'Only workflow moves take a stage';
  return null;
}

const STAGE_VERBS: Record<string, string> = { in_review: 'submitted for review', approved: 'approved', draft: 'returned to draft' };

// What was done to each entry, for the summary: "published", "submitted for review", "moved
// to Legal review" (stageName: a project's own stage's name).
export function bulkVerb(action: BulkAction, opts: { to?: WorkflowStage | undefined; scheduled?: boolean; stageName?: string | undefined } = {}): string {
  switch (action) {
    case 'publish': return opts.scheduled ? 'scheduled to publish' : 'published';
    case 'unpublish': return opts.scheduled ? 'scheduled to unpublish' : 'unpublished';
    case 'workflow': return STAGE_VERBS[opts.to ?? 'draft'] ?? `moved to ${opts.stageName ?? 'another stage'}`;
    case 'trash': return 'moved to the Trash';
    case 'restore': return 'restored';
    case 'delete_forever': return 'deleted forever';
  }
}

// "12 published, 2 skipped"
export function bulkSummary(results: readonly Pick<BulkResult, 'ok'>[], verb: string): string {
  const done = results.filter(r => r.ok).length;
  const skipped = results.length - done;
  return skipped ? `${done} ${verb}, ${skipped} skipped` : `${done} ${verb}`;
}
