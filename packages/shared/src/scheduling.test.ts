import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS } from './permissions';
import { SCHEDULE_MAX_DAYS, canCancelScheduled, canScheduleAction, scheduleTimeProblem } from './scheduling';

const perms = DEFAULT_ROLE_PERMISSIONS;
const now = new Date('2026-12-05T12:00:00Z');

describe('scheduled publishing', () => {
  it('takes times in the future, up to a year ahead', () => {
    expect(SCHEDULE_MAX_DAYS).toBe(365);
    expect(scheduleTimeProblem(new Date('2026-12-05T12:01:00Z'), now)).toBeNull();
    expect(scheduleTimeProblem(new Date('2027-12-05T12:00:00Z'), now)).toBeNull();
    expect(scheduleTimeProblem(now, now)).toBe('Pick a time in the future');
    expect(scheduleTimeProblem(new Date('2026-12-05T11:00:00Z'), now)).toBe('Pick a time in the future');
    expect(scheduleTimeProblem(new Date('2027-12-05T12:00:01Z'), now)).toBe('Pick a time within a year');
    expect(scheduleTimeProblem(new Date('nonsense'), now)).toBe('That isn’t a valid time');
  });

  it('needs the same rights as publishing or unpublishing now', () => {
    expect(canScheduleAction(perms.author, 'publish', true)).toBe(true);
    expect(canScheduleAction(perms.author, 'publish', false)).toBe(false);
    expect(canScheduleAction(perms.author, 'unpublish', true)).toBe(true);
    expect(canScheduleAction(perms.contributor, 'publish', true)).toBe(false);
    expect(canScheduleAction(perms.publisher, 'publish', false)).toBe(true);
    expect(canScheduleAction(perms.publisher, 'unpublish', false)).toBe(true);
  });

  it('lets the person who scheduled an action cancel it, and anyone who may do it to any entry', () => {
    expect(canCancelScheduled(perms.author, 'publish', true)).toBe(true);
    expect(canCancelScheduled(perms.author, 'publish', false)).toBe(false);
    expect(canCancelScheduled(perms.publisher, 'publish', false)).toBe(true);
    expect(canCancelScheduled(perms.publisher, 'unpublish', false)).toBe(true);
    expect(canCancelScheduled(perms.subscriber, 'unpublish', false)).toBe(false);
  });
});
