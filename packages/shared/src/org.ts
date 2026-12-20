import { DEFAULT_NOTIFICATION_SETTINGS, type NotificationSettings } from './notifications';

// Org- and team-level roles are fixed (not customizable per project).

export const ORG_ROLES = ['org_admin', 'member'] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

export const TEAM_ROLES = ['team_owner', 'team_admin', 'member'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

export const TEAM_ROLE_NAMES: Record<TeamRole, string> = { team_owner: 'Team owner', team_admin: 'Team admin', member: 'Member' };

// Team owners have every team admin right, and also delete the team and appoint, change or
// remove owners. Org admins act as owners of every team.
export const isTeamAdmin = (role: TeamRole | null | undefined): boolean => role === 'team_owner' || role === 'team_admin';
export const isTeamOwner = (role: TeamRole | null | undefined): boolean => role === 'team_owner';

// Whether someone with team role `caller` may give a member (now `current`, or new: null)
// the role `next`, or remove them (next: null). Team admins manage admins and members;
// owners are left to owners, so an admin can't make themselves owner and delete the team.
export function canSetTeamRole(caller: TeamRole | null | undefined, current: TeamRole | null, next: TeamRole | null): boolean {
  if (isTeamOwner(caller)) return true;
  return isTeamAdmin(caller) && current !== 'team_owner' && next !== 'team_owner';
}

// Personal access tokens look like `gpat_<43 base64url characters>` and act as the
// person who made them (for scripts and assistants such as Claude); the first
// characters are shown in the UI so people can tell them apart.
export const PERSONAL_TOKEN_PREFIX = 'gpat_';
export const MAX_PERSONAL_TOKENS = 20;

// Each person's own settings, saved with their account. 'system' follows the
// device's light or dark setting.
export const COLOR_SCHEMES = ['system', 'light', 'dark'] as const;
export type ColorScheme = (typeof COLOR_SCHEMES)[number];

// How the entry editor opens entries: the form, the document, or the live frontend site.
export const ENTRY_VIEWS = ['form', 'document', 'frontend'] as const;
export type EntryView = (typeof ENTRY_VIEWS)[number];

// How many entries the entries list shows on a page. 'all' shows up to ENTRY_LIST_MAX.
export const ENTRY_PAGE_SIZES = [10, 25, 50, 100, 'all'] as const;
export type EntryPageSize = (typeof ENTRY_PAGE_SIZES)[number];
export const ENTRY_LIST_MAX = 1000;

export interface UserPreferences {
  colorScheme: ColorScheme;
  entryView: EntryView;
  entryPageSize: EntryPageSize;
  notifications: NotificationSettings;   // which notifications they get (notifications.ts)
  emailNotifications?: boolean;          // optional SMTP email notifications (default true)
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  colorScheme: 'system', entryView: 'form', entryPageSize: 25, notifications: DEFAULT_NOTIFICATION_SETTINGS, emailNotifications: true,
};

// Lowercase letters, digits and single hyphens: safe in URLs and as unique keys.
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function trimHyphens(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && s.charCodeAt(start) === 45) start++;
  while (end > start && s.charCodeAt(end - 1) === 45) end--;
  return s.slice(start, end);
}

export function slugify(name: string, maxLength = 60): string {
  const limit = maxLength > 0 ? maxLength : 60;
  const collapsed = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  return trimHyphens(trimHyphens(collapsed).slice(0, limit));
}

export function isStrongPassword(password: string): boolean {
  return (
    password.length >= 10 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[^A-Za-z0-9]/.test(password)
  );
}

export const PASSWORD_RULES =
  'Password must be at least 10 characters and include uppercase, lowercase, a number, and a special character.';