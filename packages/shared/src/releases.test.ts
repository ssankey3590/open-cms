import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS } from './permissions';
import {
  RELEASE_LIMITS, canEditRelease, canRunRelease, releaseItemsSummary, releaseNameProblem, releaseProblemsSummary,
} from './releases';

const perms = DEFAULT_ROLE_PERMISSIONS;

describe('content releases', () => {
  it('needs a name of at most 100 characters', () => {
    expect(releaseNameProblem('Spring launch')).toBeNull();
    expect(releaseNameProblem('   ')).toBe('Give the release a name');
    expect(releaseNameProblem('x'.repeat(RELEASE_LIMITS.nameMax))).toBeNull();
    expect(releaseNameProblem('x'.repeat(RELEASE_LIMITS.nameMax + 1))).toBe(`Keep the name to ${RELEASE_LIMITS.nameMax} characters`);
  });

  it('holds up to 100 entries', () => {
    expect(RELEASE_LIMITS.maxItems).toBe(100);
  });

  it('is changed and run by people who manage releases, until it has gone out', () => {
    expect(canEditRelease(perms.publisher, 'open')).toBe(true);
    expect(canEditRelease(perms.admin, 'scheduled')).toBe(true);
    expect(canEditRelease(perms.publisher, 'released')).toBe(false);
    expect(canEditRelease(perms.editor, 'open')).toBe(false);
    expect(canEditRelease(perms.author, 'open')).toBe(false);
    expect(canRunRelease(perms.publisher, 'open', 1)).toBe(true);
    expect(canRunRelease(perms.publisher, 'scheduled', 1)).toBe(true);
    expect(canRunRelease(perms.publisher, 'open', 0)).toBe(false);
    expect(canRunRelease(perms.publisher, 'released', 3)).toBe(false);
    expect(canRunRelease(perms.editor, 'open', 3)).toBe(false);
  });

  it('says what it will do', () => {
    expect(releaseItemsSummary([])).toBe('No entries yet');
    expect(releaseItemsSummary([{ action: 'publish' }])).toBe('1 to publish');
    expect(releaseItemsSummary([{ action: 'publish' }, { action: 'publish' }, { action: 'unpublish' }])).toBe('2 to publish, 1 to unpublish');
    expect(releaseItemsSummary([{ action: 'unpublish' }, { action: 'unpublish' }])).toBe('2 to unpublish');
  });

  it('says how many entries stopped it', () => {
    expect(releaseProblemsSummary(1)).toBe('Nothing was released: 1 entry needs attention');
    expect(releaseProblemsSummary(3)).toBe('Nothing was released: 3 entries need attention');
  });
});
