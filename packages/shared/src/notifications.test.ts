import { describe, expect, it } from 'vitest';
import { DEFAULT_NOTIFICATION_SETTINGS, NOTIFICATION_LABELS, NOTIFICATION_TYPES, notificationText } from './notifications';

describe('notificationText', () => {
  it('says who did what to which entry', () => {
    expect(notificationText({ type: 'review_requested', count: 1, title: 'Kickoff', actor: 'Ava Author' })).toBe('Ava Author submitted “Kickoff” for review');
    expect(notificationText({ type: 'approved', count: 1, title: 'Kickoff', actor: 'Eddie Editor' })).toBe('Eddie Editor approved “Kickoff”');
    expect(notificationText({ type: 'returned_to_draft', count: 1, title: 'Kickoff', actor: 'Eddie Editor' })).toBe('Eddie Editor returned “Kickoff” to draft');
  });

  it('counts the entries of a bulk action', () => {
    expect(notificationText({ type: 'review_requested', count: 3, title: 'Kickoff', actor: 'Ava Author' })).toBe('Ava Author submitted 3 entries for review');
    expect(notificationText({ type: 'review_requested', count: 1, title: 'Kickoff', actor: 'Eddie Editor', stage: 'Legal review' })).toBe('Eddie Editor sent “Kickoff” to Legal review');
    expect(notificationText({ type: 'review_requested', count: 2, title: 'Kickoff', actor: 'Eddie Editor', stage: 'Legal review' })).toBe('Eddie Editor sent 2 entries to Legal review');
    expect(notificationText({ type: 'approved', count: 2, title: 'Kickoff', actor: 'Eddie Editor' })).toBe('Eddie Editor approved 2 of your entries');
    expect(notificationText({ type: 'returned_to_draft', count: 2, title: 'Kickoff', actor: 'Eddie Editor' })).toBe('Eddie Editor returned 2 of your entries to draft');
  });

  it('explains a failed scheduled action and a new membership', () => {
    expect(notificationText({ type: 'schedule_failed', count: 1, title: 'Mug', actor: null, action: 'publish', detail: 'price: Required' }))
      .toBe('Scheduled publishing of “Mug” failed: price: Required');
    expect(notificationText({ type: 'schedule_failed', count: 1, title: 'Mug', actor: null, action: 'unpublish', detail: 'Gone' }))
      .toBe('Scheduled unpublishing of “Mug” failed: Gone');
    expect(notificationText({ type: 'release_failed', count: 1, title: 'Spring launch', actor: null, detail: '2 entries need attention' }))
      .toBe('The release “Spring launch” didn’t go out: 2 entries need attention');
    expect(notificationText({ type: 'added_to_project', count: 1, title: 'Launch', actor: 'Olive Owner' })).toBe('Olive Owner added you to the project “Launch”');
    expect(notificationText({ type: 'added_to_team', count: 1, title: 'Harbor', actor: null })).toBe('Someone added you to the team “Harbor”');
  });
});

describe('notification settings', () => {
  it('has every kind on by default, each with a label', () => {
    for (const type of NOTIFICATION_TYPES) {
      expect(DEFAULT_NOTIFICATION_SETTINGS[type]).toBe(true);
      expect(NOTIFICATION_LABELS[type]).toBeTruthy();
    }
  });
});
