import { describe, expect, it } from 'vitest';
import { COMMENT_LIMITS, commentProblem, findMentions } from './comments';
import { notificationText } from './notifications';

const people = [
  { id: 'a', name: 'Ann', email: 'ann@example.com' },
  { id: 'b', name: 'Ann Lee', email: 'ann.lee@example.com' },
  { id: 'c', name: 'Bob Builder', email: 'bob@example.com' },
];

describe('findMentions', () => {
  it('finds people by @name, longest name first, in the order they appear', () => {
    expect(findMentions('@Bob Builder and @Ann Lee, please look', people)).toEqual(['c', 'b']);
    expect(findMentions('Thanks @Ann!', people)).toEqual(['a']);
  });

  it('ignores case, repeats, and names that run on into another word', () => {
    expect(findMentions('@ann @ANN', people)).toEqual(['a']);
    expect(findMentions('@Annette said so', people)).toEqual([]);
  });

  it('finds people by @email too', () => {
    expect(findMentions('cc @bob@example.com.', people)).toEqual(['c']);
  });

  it('needs the @ to start a word', () => {
    expect(findMentions('mail ann@example.com', people)).toEqual([]);
    expect(findMentions('', people)).toEqual([]);
  });
});

describe('commentProblem', () => {
  it('needs some text, within the limit', () => {
    expect(commentProblem('  ')).toBe('Write a comment first');
    expect(commentProblem('x'.repeat(COMMENT_LIMITS.maxLength + 1))).toBe(`A comment can be at most ${COMMENT_LIMITS.maxLength} characters`);
    expect(commentProblem('Looks good')).toBeNull();
  });
});

describe('mention notifications', () => {
  it('say who mentioned you and where', () => {
    expect(notificationText({ type: 'mentioned', count: 1, title: 'Kickoff', actor: 'Ava Author' })).toBe('Ava Author mentioned you in a comment on “Kickoff”');
    expect(notificationText({ type: 'mentioned', count: 2, title: 'Kickoff', actor: null })).toBe('Someone mentioned you in comments on 2 entries');
  });
});
