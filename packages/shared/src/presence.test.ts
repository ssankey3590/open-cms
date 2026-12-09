import { describe, expect, it } from 'vitest';
import { PRESENCE_LIMITS, editWarning, isEditing, presenceSummary, type PresencePerson } from './presence';

const person = (name: string, state: PresencePerson['state'], you = false): PresencePerson => ({
  id: name, name, state, since: '2026-01-01T00:00:00.000Z', seenAt: '2026-01-01T00:00:00.000Z', you,
});

describe('isEditing', () => {
  it('counts a change made within the idle period as editing', () => {
    expect(isEditing(null, 1000)).toBe(false);
    expect(isEditing(1000, 1000 + PRESENCE_LIMITS.editingIdleMs - 1)).toBe(true);
    expect(isEditing(1000, 1000 + PRESENCE_LIMITS.editingIdleMs)).toBe(false);
  });

  it('waits for more than two missed heartbeats before someone counts as gone', () => {
    expect(PRESENCE_LIMITS.timeoutMs).toBeGreaterThan(2 * PRESENCE_LIMITS.heartbeatMs);
  });
});

describe('presenceSummary', () => {
  it('says nothing when no one else is there, and leaves you out', () => {
    expect(presenceSummary([])).toBeNull();
    expect(presenceSummary([person('Me', 'editing', true)])).toBeNull();
  });

  it('names who is editing, then who is viewing', () => {
    expect(presenceSummary([person('Sam', 'viewing'), person('Ava', 'editing')])).toBe('Ava is editing · Sam is viewing');
    expect(presenceSummary([person('Sam', 'viewing'), person('Bo', 'viewing')])).toBe('Sam and Bo are viewing');
    expect(presenceSummary([person('A', 'editing'), person('B', 'editing'), person('C', 'editing')])).toBe('A, B and C are editing');
  });

  it('names a person without a name as someone', () => {
    expect(presenceSummary([{ ...person('x', 'viewing'), name: null }])).toBe('Someone is viewing');
  });
});

describe('editWarning', () => {
  const others = [person('Ava Author', 'editing'), person('Sam', 'viewing')];

  it('warns only about other people editing', () => {
    expect(editWarning([person('Sam', 'viewing'), person('Me', 'editing', true)], { editing: false, confirmed: false })).toBeNull();
  });

  it('stops you before you type, until you choose to edit anyway', () => {
    expect(editWarning(others, { editing: false, confirmed: false })).toEqual({
      blocking: true,
      message: 'Ava Author is editing this entry right now. If you change it too, whoever saves second gets a conflict and has to load the other’s version.',
    });
    expect(editWarning(others, { editing: false, confirmed: true })?.blocking).toBe(false);
  });

  it('never stops you in the middle of your own edits', () => {
    expect(editWarning(others, { editing: true, confirmed: false })?.blocking).toBe(false);
  });

  it('names several people editing', () => {
    expect(editWarning([person('A', 'editing'), person('B', 'editing')], { editing: false, confirmed: false })?.message)
      .toMatch(/^A and B are editing this entry right now\./);
  });
});
