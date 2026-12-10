import { describe, expect, it } from 'vitest';
import type { AppNotification } from '../types/api';
import { notificationLink } from './notificationLink';

const base: AppNotification = {
  id: 'n1', type: 'review_requested', text: '', title: 'Kickoff', count: 1, read: false, createdAt: '2026-01-01T00:00:00Z',
  actor: null, projectId: 'p1', teamId: null, entryId: 'e1', entryIds: ['e1'], releaseId: null,
};

describe('notificationLink', () => {
  it('opens the entry, or the entries list for a bulk action', () => {
    expect(notificationLink(base)).toBe('/projects/p1/entries/e1');
    expect(notificationLink({ ...base, count: 2, entryId: null, entryIds: ['e1', 'e2'] })).toBe('/projects/p1?tab=entries');
  });

  it('opens the entry with its comments for a mention', () => {
    expect(notificationLink({ ...base, type: 'mentioned' })).toBe('/projects/p1/entries/e1?comments=open');
  });

  it('opens the release that failed, in the Releases view', () => {
    expect(notificationLink({ ...base, type: 'release_failed', entryId: null, entryIds: [], releaseId: 'r9' }))
      .toBe('/projects/p1?tab=entries&view=releases&release=r9');
    expect(notificationLink({ ...base, type: 'release_failed', entryId: null, entryIds: [], releaseId: null }))
      .toBe('/projects/p1?tab=entries&view=releases');
  });

  it('opens the project or the team someone was added to', () => {
    expect(notificationLink({ ...base, type: 'added_to_project', entryId: null, entryIds: [] })).toBe('/projects/p1');
    expect(notificationLink({ ...base, type: 'added_to_team', projectId: null, teamId: 't1', entryId: null, entryIds: [] })).toBe('/teams/t1');
  });
});
