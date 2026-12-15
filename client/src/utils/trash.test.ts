import { describe, expect, it } from 'vitest';
import { emptyTrashQuestion, selectAllLabel } from './trash';

describe('emptyTrashQuestion', () => {
  it('counts every entry in the Trash, not just the ones shown', () => {
    expect(emptyTrashQuestion(620)).toBe("Delete all 620 entries in the Trash forever, with their history? This can't be undone.");
  });

  it('says entry for one', () => {
    expect(emptyTrashQuestion(1)).toBe("Delete all 1 entry in the Trash forever, with their history? This can't be undone.");
  });
});

describe('selectAllLabel', () => {
  it('selects every entry when all of them are shown', () => {
    expect(selectAllLabel(3, 3)).toBe('Select every entry in the Trash');
  });

  it('says it selects only the ones shown when the Trash holds more', () => {
    expect(selectAllLabel(500, 620)).toBe('Select the 500 entries shown');
  });
});
