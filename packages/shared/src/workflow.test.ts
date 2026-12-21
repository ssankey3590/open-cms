import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, type MemberRole } from './permissions';
import {
  TRANSITIONS, allowedTransitions, canDeleteEntry, canEditEntry, canPublishEntry, canUnpublishEntry, findTransition, isWorkflowStage,
  stageAfterEdit, stageLabel, workflowOrder, workflowTransitions, type CustomStage, type WorkflowStage,
} from './workflow';

const perms = DEFAULT_ROLE_PERMISSIONS;
const targets = (...args: Parameters<typeof allowedTransitions>) => allowedTransitions(...args).map(t => t.to);

describe('entry ownership', () => {
  it('lets contributors edit and delete only their own entries', () => {
    expect(canEditEntry(perms.contributor, true)).toBe(true);
    expect(canEditEntry(perms.contributor, false)).toBe(false);
    expect(canDeleteEntry(perms.contributor, false)).toBe(false);
  });

  it('lets editors edit and delete anyone\'s entries', () => {
    expect(canEditEntry(perms.editor, false)).toBe(true);
    expect(canDeleteEntry(perms.editor, false)).toBe(true);
  });

  it('lets authors publish their own entries, and publishers anyone\'s', () => {
    expect(canPublishEntry(perms.contributor, true)).toBe(false);
    expect(canPublishEntry(perms.author, true)).toBe(true);
    expect(canPublishEntry(perms.author, false)).toBe(false);
    expect(canUnpublishEntry(perms.editor, true)).toBe(false);
    expect(canPublishEntry(perms.publisher, false)).toBe(true);
    expect(canUnpublishEntry(perms.publisher, false)).toBe(true);
  });

  it('gives subscribers read access only', () => {
    expect(canEditEntry(perms.subscriber, true)).toBe(false);
    expect(targets('draft', perms.subscriber, true)).toEqual([]);
  });
});

describe('workflow', () => {
  it('lets an author submit their own draft, but not someone else\'s', () => {
    expect(targets('draft', perms.contributor, true)).toEqual(['in_review']);
    expect(targets('draft', perms.contributor, false)).toEqual([]);
  });

  it('lets an author withdraw their entry from review, but not approve it', () => {
    expect(targets('in_review', perms.contributor, true)).toEqual(['draft']);
  });

  it('lets an editor approve, return to draft and reopen', () => {
    expect(targets('in_review', perms.editor, false)).toEqual(['approved', 'draft']);
    expect(targets('approved', perms.editor, false)).toEqual(['draft']);
  });

  it('accepts a Set of permissions', () => {
    expect(targets('in_review', new Set(perms.editor), false)).toEqual(['approved', 'draft']);
  });

  it('returns an approved entry to draft when it is edited', () => {
    expect(stageAfterEdit('approved')).toBe('draft');
    expect(stageAfterEdit('in_review')).toBe('in_review');
  });
});

describe('custom workflow stages', () => {
  const legal: CustomStage = { key: 'stage:legal', name: 'Legal review', enter: ['editor'], leave: ['admin'] };
  const brand: CustomStage = { key: 'stage:brand', name: 'Brand review', enter: ['admin'], leave: ['publisher'] };
  const stages = [legal, brand];
  const moves = (stage: WorkflowStage, role: MemberRole, isOwn = false) =>
    allowedTransitions(stage, perms[role as keyof typeof perms] ?? [], isOwn, { stages, role }).map(t => t.to);

  it('puts them between In review and Approved, in their order', () => {
    expect(workflowOrder(stages)).toEqual(['draft', 'in_review', 'stage:legal', 'stage:brand', 'approved']);
    expect(workflowOrder([])).toEqual(['draft', 'in_review', 'approved']);
  });

  it('labels each stage, and a removed one as such', () => {
    expect(stageLabel('in_review', stages)).toBe('In review');
    expect(stageLabel('stage:brand', stages)).toBe('Brand review');
    expect(stageLabel('stage:gone', stages)).toBe('Removed stage');
  });

  it('leaves the built-in workflow as it was without them', () => {
    expect(workflowTransitions([])).toEqual(TRANSITIONS);
  });

  it('sends an entry in review on to the first stage instead of approving it', () => {
    expect(moves('in_review', 'editor')).toEqual(['stage:legal', 'draft']);
    expect(findTransition('in_review', 'approved', stages)).toBeUndefined();
    expect(findTransition('in_review', 'stage:legal', stages)).toMatchObject({ label: 'Send to Legal review', requiresValid: true });
  });

  it('lets the stage\'s "moved in by" roles move entries into it', () => {
    expect(moves('in_review', 'publisher')).toEqual(['draft']);
    expect(moves('in_review', 'admin')).toEqual(['draft']);
  });

  it('needs both the right to move out of a stage and into the next', () => {
    expect(moves('stage:legal', 'admin')).toEqual(['stage:brand', 'draft']);
    expect(moves('stage:legal', 'editor')).toEqual([]);
  });

  it('approves from the last stage with its "moved out by" roles', () => {
    expect(moves('stage:brand', 'publisher')).toEqual(['approved', 'draft']);
    expect(findTransition('stage:brand', 'approved', stages)?.label).toBe('Approve');
    expect(moves('stage:brand', 'admin')).toEqual([]);
  });

  it('always lets owners move entries, and nobody without a role', () => {
    expect(moves('stage:legal', 'owner')).toEqual(['stage:brand', 'draft']);
    expect(allowedTransitions('stage:legal', perms.admin, false, { stages, role: null })).toEqual([]);
  });

  it('works with custom roles and multiple effective roles', () => {
    const lawyer: CustomStage = { ...legal, leave: ['custom:lawyer'] };
    expect(allowedTransitions('stage:legal', [], false, { stages: [lawyer], role: 'custom:lawyer' }).map(t => t.to)).toEqual(['approved', 'draft']);
    expect(allowedTransitions('stage:legal', [], false, { stages: [lawyer], role: ['admin', 'custom:lawyer'] }).map(t => t.to)).toEqual(['approved', 'draft']);
    expect(allowedTransitions('stage:legal', [], false, { stages, role: ['admin', 'subscriber'] }).map(t => t.to)).toEqual(['stage:brand', 'draft']);
    expect(allowedTransitions('stage:legal', [], false, { stages, role: ['owner'] }).map(t => t.to)).toEqual(['stage:brand', 'draft']);
  });

  it('keeps an entry in its stage when it is edited', () => {
    expect(stageAfterEdit('stage:legal')).toBe('stage:legal');
  });

  it('tells stage keys apart from anything else', () => {
    expect(isWorkflowStage('stage:legal_review')).toBe(true);
    expect(isWorkflowStage('in_review')).toBe(true);
    expect(isWorkflowStage('stage:')).toBe(false);
    expect(isWorkflowStage('published')).toBe(false);
  });
});
