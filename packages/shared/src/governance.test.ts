import { describe, expect, it } from 'vitest';
import {
  AUDIT_EXPORT_FORMATS,
  AUDIT_SCOPES,
  ENTRY_SORTS,
  ENTRY_SORT_LABELS,
  PUBLISH_STATUSES,
  PUBLISH_STATUS_LABELS,
  auditToCsv,
  isStalePublished,
  staleEnvironments,
} from './governance';

describe('governance shared helpers', () => {
  it('defines entry sort and publish status catalogs with labels', () => {
    for (const s of ENTRY_SORTS) expect(ENTRY_SORT_LABELS[s]).toBeTruthy();
    for (const p of PUBLISH_STATUSES) expect(PUBLISH_STATUS_LABELS[p]).toBeTruthy();
    expect(AUDIT_EXPORT_FORMATS).toEqual(['csv', 'json']);
    expect(AUDIT_SCOPES).toEqual(['all', 'org', 'team', 'project']);
  });

  it('detects stale published environments when entry version exceeds published version', () => {
    const published = [
      { environment: 'staging', version: 3 },
      { environment: 'production', version: 2 },
    ];
    expect(staleEnvironments(3, published)).toEqual(['production']);
    expect(isStalePublished(3, published)).toBe(true);
    expect(staleEnvironments(2, [{ environment: 'production', version: 2 }])).toEqual([]);
    expect(isStalePublished(2, [{ environment: 'production', version: 2 }])).toBe(false);
    expect(isStalePublished(1, [])).toBe(false);
  });

  it('exports project audit rows to CSV with UTF-8 BOM, quoting, and formula protection', () => {
    const csv = auditToCsv([
      {
        createdAt: '2026-06-01T12:00:00.000Z',
        action: 'entry.created',
        actorName: '=CMD()',
        actorEmail: 'ada@example.com',
        targetType: 'entry',
        targetId: 'abc123',
        details: { title: 'Hello, "world"' },
      },
    ]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const lines = csv.slice(1).trim().split('\r\n');
    expect(lines[0]).toBe('Time,Action,Actor,Actor email,Target type,Target ID,Details');
    expect(lines[1]).toContain("'=CMD()");
    expect(lines[1]).toContain('entry.created');
    expect(lines[1]).toContain('Hello, \\""world\\""');
  });

  it('includes scope, team, and project columns for org audit CSV export', () => {
    const csv = auditToCsv([
      {
        createdAt: '2026-06-01T12:00:00.000Z',
        scope: 'org',
        teamName: '',
        projectName: '',
        action: 'retention.changed',
        actorName: 'Admin',
        actorEmail: 'admin@example.com',
        targetType: '',
        targetId: '',
        details: { to: { jobs: 14 } },
      },
    ], { includeScope: true });
    const lines = csv.slice(1).trim().split('\r\n');
    expect(lines[0]).toBe('Time,Scope,Team,Project,Action,Actor,Actor email,Target type,Target ID,Details');
    expect(lines[1]).toContain(',org,,,retention.changed,Admin,admin@example.com');
  });
});
