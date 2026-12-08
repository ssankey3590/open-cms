// A project's own workflow stages (docs/design.md §4 "Workflow stages"): what makes a list of
// them valid, for the server (PUT /projects/:id/workflow) and the Workflow tab alike. The
// moves between them are in workflow.ts.
import { toUid } from './fields';
import type { MemberRole } from './permissions';
import { STAGE_LABELS, type CustomStageKey } from './workflow';

export const MAX_WORKFLOW_STAGES = 8;
export const STAGE_NAME_MAX = 60;

export interface StageInput {
  name: string;
  enter: readonly string[];
  leave: readonly string[];
}

// Null when the stages can be saved; otherwise what's wrong, in the words the app shows.
// roles: every role of the project (default ones and its custom roles' keys).
export function workflowStagesProblem(stages: readonly StageInput[], roles: readonly string[]): string | null {
  if (stages.length > MAX_WORKFLOW_STAGES) return `A project can have at most ${MAX_WORKFLOW_STAGES} stages of its own`;
  const taken = Object.values(STAGE_LABELS).map(n => n.toLowerCase());
  for (const stage of stages) {
    const name = stage.name.trim();
    if (!name) return 'Every stage needs a name';
    if (name.length > STAGE_NAME_MAX) return `A stage's name can be at most ${STAGE_NAME_MAX} characters`;
    if (taken.includes(name.toLowerCase())) return `There's already a stage called "${name}"`;
    taken.push(name.toLowerCase());
    const unknown = [...stage.enter, ...stage.leave].find(r => !roles.includes(r));
    if (unknown) return `Unknown role: ${unknown}`;
  }
  return null;
}

// Owners may always move entries, so they're never listed; each role once.
export function cleanStageRoles(roles: readonly MemberRole[]): MemberRole[] {
  return [...new Set(roles)].filter(r => r !== 'owner');
}

// A new stage's key, from its name; it stays when the stage is renamed.
export function newStageKey(name: string, taken: readonly string[]): CustomStageKey {
  const base = `stage:${/[a-z0-9]/i.test(name) ? toUid(name) : 'stage'}`;
  let key = base;
  for (let i = 2; taken.includes(key); i++) key = `${base}_${i}`;
  return key as CustomStageKey;
}
