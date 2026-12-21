// Entry workflow and ownership rules. The server enforces them; the editor uses the
// same functions to decide which buttons to show.
// A project's owners can add review stages of their own between In review and Approved
// (project.workflowStages; validation in workflowStages.ts): with none, the workflow is the
// built-in one, TRANSITIONS.
import type { MemberRole, Permission } from './permissions';

// The built-in stages every project has.
export const WORKFLOW_STAGES = ['draft', 'in_review', 'approved'] as const;
export type BuiltInStage = (typeof WORKFLOW_STAGES)[number];
// A project's own stage; the key stays when the stage is renamed.
export type CustomStageKey = `stage:${string}`;
export type WorkflowStage = BuiltInStage | CustomStageKey;

export interface CustomStage {
  key: CustomStageKey;
  name: string;
  enter: MemberRole[];   // roles that may move entries into it (owners always may)
  leave: MemberRole[];   // roles that may move entries out of it: on, or back to draft
}

export const STAGE_KEY_PATTERN = /^stage:[a-z0-9_]{1,64}$/;
export function isWorkflowStage(value: string): value is WorkflowStage {
  return (WORKFLOW_STAGES as readonly string[]).includes(value) || STAGE_KEY_PATTERN.test(value);
}

export const STAGE_LABELS: Record<BuiltInStage, string> = {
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

export type StageRole = MemberRole | readonly MemberRole[] | null | undefined;

export interface Transition {
  from: WorkflowStage;
  to: WorkflowStage;
  label: string;
  // Moving here needs the entry to pass full validation (required fields filled in).
  requiresValid: boolean;
  // role: the caller's effective project role(s), for custom stages; null when they have none
  // (or the entry's content type is outside their role's).
  allowed: (perms: Perms, isOwn: boolean, role?: StageRole) => boolean;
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

// Draft, In review, the project's own stages in their order, Approved.
export function workflowOrder(stages: readonly CustomStage[] = []): WorkflowStage[] {
  return ['draft', 'in_review', ...stages.map(s => s.key), 'approved'];
}

export function stageLabel(stage: WorkflowStage | string, stages: readonly CustomStage[] = []): string {
  return STAGE_LABELS[stage as BuiltInStage] ?? stages.find(s => s.key === stage)?.name ?? 'Removed stage';
}

const mayMove = (roles: readonly MemberRole[], role: StageRole): boolean => {
  if (!role) return false;
  const list = Array.isArray(role) ? role : [role];
  return list.includes('owner') || list.some(r => roles.includes(r));
};

// The moves between the stages: TRANSITIONS without stages of its own. With them, an entry in
// review is sent on to the first one (by its "moved in by" roles) instead of being approved;
// from one to the next needs moving it out of the one (its "moved out by" roles) and into the
// other; from the last, moving it out approves it; and from any, moving it out may send it
// back to draft.
export function workflowTransitions(stages: readonly CustomStage[] = []): Transition[] {
  if (!stages.length) return [...TRANSITIONS];
  const [submit, , withdraw, reopen] = TRANSITIONS as [Transition, Transition, Transition, Transition];
  const out: Transition[] = [submit, {
    from: 'in_review', to: stages[0]!.key, label: `Send to ${stages[0]!.name}`, requiresValid: true,
    allowed: (_p, _o, role) => mayMove(stages[0]!.enter, role),
  }, withdraw];
  stages.forEach((stage, i) => {
    const next = stages[i + 1];
    out.push(next
      ? {
        from: stage.key, to: next.key, label: `Send to ${next.name}`, requiresValid: true,
        allowed: (_p, _o, role) => mayMove(stage.leave, role) && mayMove(next.enter, role),
      }
      : { from: stage.key, to: 'approved', label: 'Approve', requiresValid: true, allowed: (_p, _o, role) => mayMove(stage.leave, role) });
    out.push({ from: stage.key, to: 'draft', label: 'Return to draft', requiresValid: false, allowed: (_p, _o, role) => mayMove(stage.leave, role) });
  });
  return [...out, reopen];
}

export interface StageOptions {
  stages?: readonly CustomStage[] | undefined;
  role?: StageRole;
}

export function findTransition(from: WorkflowStage, to: WorkflowStage, stages: readonly CustomStage[] = []): Transition | undefined {
  return workflowTransitions(stages).find(t => t.from === from && t.to === to);
}

export function allowedTransitions(stage: WorkflowStage, perms: Perms, isOwn: boolean, opts: StageOptions = {}): Transition[] {
  return workflowTransitions(opts.stages).filter(t => t.from === stage && t.allowed(perms, isOwn, opts.role));
}

// Editing an approved entry invalidates the approval: the save returns it to draft.
export function stageAfterEdit(stage: WorkflowStage): WorkflowStage {
  return stage === 'approved' ? 'draft' : stage;
}