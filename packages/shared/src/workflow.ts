// Entry workflow and ownership rules. The server enforces them; the editor uses the
// same functions to decide which buttons to show.
import type { Permission } from './permissions';

export const WORKFLOW_STAGES = ['draft', 'in_review', 'approved'] as const;
export type WorkflowStage = (typeof WORKFLOW_STAGES)[number];

export const STAGE_LABELS: Record<WorkflowStage, string> = {
  draft: 'Draft',
  in_review: 'In review',
  approved: 'Approved',
};

type Perms = ReadonlySet<Permission> | readonly Permission[];
const has = (perms: Perms, p: Permission) => ('has' in perms ? perms.has(p) : perms.includes(p));

// isOwn: the caller created the entry.
export function canEditEntry(perms: Perms, isOwn: boolean): boolean {
  return has(perms, 'entries.update.any') || (isOwn && has(perms, 'entries.update.own'));
}

export function canDeleteEntry(perms: Perms, isOwn: boolean): boolean {
  return has(perms, 'entries.delete.any') || (isOwn && has(perms, 'entries.delete.own'));
}

export function canPublishEntry(perms: Perms, isOwn: boolean): boolean {
  return has(perms, 'entries.publish.any') || (isOwn && has(perms, 'entries.publish.own'));
}

export function canUnpublishEntry(perms: Perms, isOwn: boolean): boolean {
  return has(perms, 'entries.unpublish.any') || (isOwn && has(perms, 'entries.unpublish.own'));
}

export interface Transition {
  from: WorkflowStage;
  to: WorkflowStage;
  label: string;
  // Moving here needs the entry to pass full validation (required fields filled in).
  requiresValid: boolean;
  allowed: (perms: Perms, isOwn: boolean) => boolean;
}

export const TRANSITIONS: readonly Transition[] = [
  {
    from: 'draft', to: 'in_review', label: 'Submit for review', requiresValid: true,
    allowed: (perms, isOwn) => has(perms, 'entries.submit_review') && canEditEntry(perms, isOwn),
  },
  {
    from: 'in_review', to: 'approved', label: 'Approve', requiresValid: true,
    allowed: perms => has(perms, 'entries.approve'),
  },
  {
    // A reviewer sends it back, or its author withdraws it.
    from: 'in_review', to: 'draft', label: 'Return to draft', requiresValid: false,
    allowed: (perms, isOwn) => has(perms, 'entries.approve') || canEditEntry(perms, isOwn),
  },
  {
    from: 'approved', to: 'draft', label: 'Reopen', requiresValid: false,
    allowed: perms => has(perms, 'entries.approve'),
  },
];

export function findTransition(from: WorkflowStage, to: WorkflowStage): Transition | undefined {
  return TRANSITIONS.find(t => t.from === from && t.to === to);
}

export function allowedTransitions(stage: WorkflowStage, perms: Perms, isOwn: boolean): Transition[] {
  return TRANSITIONS.filter(t => t.from === stage && t.allowed(perms, isOwn));
}

// Editing an approved entry invalidates the approval: the save returns it to draft.
export function stageAfterEdit(stage: WorkflowStage): WorkflowStage {
  return stage === 'approved' ? 'draft' : stage;
}