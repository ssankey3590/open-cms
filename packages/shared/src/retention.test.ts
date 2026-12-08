import { describe, expect, it } from 'vitest';
import { HISTORY_KEPT_VERSIONS, RETENTION_DEFAULTS, RETENTION_KINDS, RETENTION_LIMITS, retentionCutoff, retentionProblem } from './retention';

const DAY = 24 * 60 * 60 * 1000;

describe('retention settings', () => {
  it('keeps operational records for a while and content records forever by default', () => {
    expect(RETENTION_DEFAULTS).toEqual({
      jobs: 7, webhookDeliveries: 30, scheduledActions: 90, exports: null, auditLog: null, entryHistory: null, notifications: 90,
    });
    expect(Object.keys(RETENTION_DEFAULTS).sort()).toEqual([...RETENTION_KINDS].sort());
    expect(HISTORY_KEPT_VERSIONS).toBe(20);
  });

  it('accepts whole days within the limits, or null for forever, for any of the kinds', () => {
    expect(retentionProblem({ jobs: 1, auditLog: null })).toBeNull();
    expect(retentionProblem({ exports: RETENTION_LIMITS.maxDays })).toBeNull();
    expect(retentionProblem({})).toBeNull();
  });

  it('refuses unknown kinds, fractions, zero, negatives and periods past the limit', () => {
    expect(retentionProblem({ sessions: 5 })).toBe('Unknown setting "sessions"');
    expect(retentionProblem({ jobs: 1.5 })).toBe('Finished jobs: give a whole number of days from 1 to 3650, or keep forever');
    expect(retentionProblem({ jobs: 0 })).toMatch(/^Finished jobs: /);
    expect(retentionProblem({ auditLog: -3 })).toMatch(/^Audit log: /);
    expect(retentionProblem({ exports: RETENTION_LIMITS.maxDays + 1 })).toMatch(/^Exports: /);
    expect(retentionProblem({ exports: '30' })).toMatch(/^Exports: /);
    expect(retentionProblem(null)).toBe('Give the settings as an object');
    expect(retentionProblem([])).toBe('Give the settings as an object');
  });

  it('counts the cutoff back from now, and has none for forever', () => {
    const now = new Date('2026-12-07T00:00:00Z');
    expect(retentionCutoff(30, now)).toEqual(new Date(now.getTime() - 30 * DAY));
    expect(retentionCutoff(null, now)).toBeNull();
  });
});
