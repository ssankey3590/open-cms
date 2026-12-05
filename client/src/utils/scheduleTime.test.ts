import { describe, expect, it } from 'vitest';
import { fromLocalInput, toLocalInput } from './scheduleTime';

describe('the Later time picker', () => {
  it('shows a time in this computer\'s time zone, to the minute', () => {
    const at = new Date(2026, 11, 5, 9, 7, 42);   // local time
    expect(toLocalInput(at)).toBe('2026-12-05T09:07');
  });

  it('reads the picked local time back as the moment it means', () => {
    const at = fromLocalInput('2026-12-24T18:30');
    expect(at).not.toBeNull();
    expect(at!.getTime()).toBe(new Date(2026, 11, 24, 18, 30).getTime());
    expect(toLocalInput(at!)).toBe('2026-12-24T18:30');
  });

  it('reads nothing from an empty or broken value', () => {
    expect(fromLocalInput('')).toBeNull();
    expect(fromLocalInput('tomorrow')).toBeNull();
  });
});
