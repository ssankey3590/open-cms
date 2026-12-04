import { PASSWORD_RULES, isStrongPassword } from '@opencms/shared';

// What's wrong with a new password typed into a change-password form, or '' (also while
// it's still being typed: empty fields aren't problems yet). The server checks again.
export function newPasswordProblem({ current, next, confirm }: { current: string; next: string; confirm: string }): string {
  if (!next) return '';
  if (!isStrongPassword(next)) return PASSWORD_RULES;
  if (next === current) return 'Choose a password other than your current one.';
  if (confirm && confirm !== next) return "The new passwords don't match.";
  return '';
}
