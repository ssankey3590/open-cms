import { describe, expect, it } from 'vitest';
import { BULK_ACTIONS, BULK_LIMIT, bulkActionProblem, bulkSummary, bulkVerb } from './bulk';

const ok = (id: string) => ({ id, title: id, ok: true });
const skipped = (id: string) => ({ id, title: id, ok: false, error: { code: 'forbidden', message: 'No' } });

describe('bulk actions', () => {
  it('covers publishing, the workflow and the Trash, up to 100 entries at a time', () => {
    expect(BULK_ACTIONS).toEqual(['publish', 'unpublish', 'workflow', 'trash', 'restore', 'delete_forever']);
    expect(BULK_LIMIT).toBe(100);
  });

  it('says what was done in words people use', () => {
    expect(bulkVerb('publish')).toBe('published');
    expect(bulkVerb('workflow', { to: 'stage:legal', stageName: 'Legal review' })).toBe('moved to Legal review');
    expect(bulkVerb('workflow', { to: 'approved', stageName: 'Approved' })).toBe('approved');
    expect(bulkVerb('publish', { scheduled: true })).toBe('scheduled to publish');
    expect(bulkVerb('unpublish')).toBe('unpublished');
    expect(bulkVerb('unpublish', { scheduled: true })).toBe('scheduled to unpublish');
    expect(bulkVerb('workflow', { to: 'in_review' })).toBe('submitted for review');
    expect(bulkVerb('workflow', { to: 'approved' })).toBe('approved');
    expect(bulkVerb('workflow', { to: 'draft' })).toBe('returned to draft');
    expect(bulkVerb('trash')).toBe('moved to the Trash');
    expect(bulkVerb('restore')).toBe('restored');
    expect(bulkVerb('delete_forever')).toBe('deleted forever');
  });

  it('sums up the results: how many were done and how many skipped', () => {
    const results = [...Array.from({ length: 12 }, (_, i) => ok(`e${i}`)), skipped('x'), skipped('y')];
    expect(bulkSummary(results, 'published')).toBe('12 published, 2 skipped');
    expect(bulkSummary([ok('a')], 'approved')).toBe('1 approved');
    expect(bulkSummary([skipped('a')], 'restored')).toBe('0 restored, 1 skipped');
  });

  it('checks that an action has what it needs', () => {
    expect(bulkActionProblem({ action: 'publish' })).toBe('Choose the environments to publish to');
    expect(bulkActionProblem({ action: 'unpublish', environments: [] })).toBe('Choose the environments to unpublish from');
    expect(bulkActionProblem({ action: 'publish', environments: ['production'] })).toBeNull();
    expect(bulkActionProblem({ action: 'publish', environments: ['production'], at: '2026-12-24T09:00:00Z' })).toBeNull();
    expect(bulkActionProblem({ action: 'workflow' })).toBe('Choose the stage to move the entries to');
    expect(bulkActionProblem({ action: 'workflow', to: 'approved' })).toBeNull();
    expect(bulkActionProblem({ action: 'trash', at: '2026-12-24T09:00:00Z' })).toBe('Only publishing and unpublishing can be scheduled');
    expect(bulkActionProblem({ action: 'trash', environments: ['production'] })).toBe('Only publishing and unpublishing go to environments');
    expect(bulkActionProblem({ action: 'restore', to: 'draft' })).toBe('Only workflow moves take a stage');
    expect(bulkActionProblem({ action: 'delete_forever' })).toBeNull();
  });
});
