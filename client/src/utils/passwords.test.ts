import { describe, expect, it } from 'vitest';
import { PASSWORD_RULES } from '@opencms/shared';
import { newPasswordProblem } from './passwords';

describe('newPasswordProblem', () => {
  const ok = { current: 'Old-Passw0rd!', next: 'N3w-Password!', confirm: 'N3w-Password!' };

  it('accepts a new password that follows the rules and is typed twice', () => {
    expect(newPasswordProblem(ok)).toBe('');
  });

  it('says nothing while the new password is still empty', () => {
    expect(newPasswordProblem({ ...ok, next: '', confirm: '' })).toBe('');
  });

  it('asks for the password rules', () => {
    expect(newPasswordProblem({ ...ok, next: 'short', confirm: 'short' })).toBe(PASSWORD_RULES);
  });

  it('asks for the same password twice', () => {
    expect(newPasswordProblem({ ...ok, confirm: 'N3w-Password?' })).toBe("The new passwords don't match.");
    expect(newPasswordProblem({ ...ok, confirm: '' })).toBe('');
  });

  it('asks for a password other than the current one', () => {
    expect(newPasswordProblem({ ...ok, next: ok.current, confirm: ok.current })).toBe('Choose a password other than your current one.');
  });
});
