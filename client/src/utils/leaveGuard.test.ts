import { describe, expect, it } from 'vitest';
import { LEAVE_UNSAVED_QUESTION, blocksLeaving } from './leaveGuard';

const builder = { pathname: '/projects/p1/content-types/article' };

describe('blocksLeaving', () => {
  it('asks before following a link away from unsaved changes', () => {
    expect(blocksLeaving({ unsaved: true, allowed: false }, builder, { pathname: '/projects/p1/block-groups/hero' })).toBe(true);
  });

  it('lets saved work go without asking', () => {
    expect(blocksLeaving({ unsaved: false, allowed: false }, builder, { pathname: '/projects/p1' })).toBe(false);
  });

  it("doesn't ask when the page stays (only the query changes)", () => {
    expect(blocksLeaving({ unsaved: true, allowed: false }, builder, { pathname: builder.pathname })).toBe(false);
  });

  it("doesn't ask once leaving was allowed (after deleting)", () => {
    expect(blocksLeaving({ unsaved: true, allowed: true }, builder, { pathname: '/projects/p1' })).toBe(false);
  });

  it('asks in plain words', () => {
    expect(LEAVE_UNSAVED_QUESTION).toBe('You have unsaved changes. Leave this page and lose them?');
  });
});
