// Database documents → API responses: string ids, no password hashes, no internal counters.
import { DEFAULT_PREFERENCES, type UserPreferences } from '@opencms/shared';
import type { ProjectDoc, TeamDoc, UserDoc } from '../db/schema';
import { projectLocales } from './locales';

export function userDto(u: Pick<UserDoc, '_id' | 'email' | 'name' | 'orgRole'>) {
  return { id: u._id.toHexString(), email: u.email, name: u.name, orgRole: u.orgRole };
}

// The signed-in person, with their own settings (not shown to anyone else).
// mustChangePassword: signed in with a temporary password an org admin gave them.
export function currentUserDto(u: Pick<UserDoc, '_id' | 'email' | 'name' | 'orgRole' | 'mustChangePassword' | 'preferences'> & { mfa?: UserDoc['mfa']; mfaEnabled?: boolean }) {
  return {
    ...userDto(u),
    mustChangePassword: u.mustChangePassword === true,
    mfaEnabled: u.mfaEnabled ?? (u.mfa?.enabled === true),
    preferences: preferencesDto(u.preferences),
  };
}

export function preferencesDto(p: UserDoc['preferences']): UserPreferences {
  return { ...DEFAULT_PREFERENCES, ...p, notifications: { ...DEFAULT_PREFERENCES.notifications, ...p?.notifications } };
}

// The org admin's user list also shows account status, and until when sign-in is paused
// after too many wrong passwords (services/loginThrottle.ts signInLocks; null if it isn't),
// and whether they still have to replace a temporary password.
export function adminUserDto(u: UserDoc, signInLockedUntil: Date | null = null) {
  return {
    ...userDto(u),
    isActive: u.isActive,
    mustChangePassword: u.mustChangePassword === true,
    mfaEnabled: u.mfa?.enabled === true,
    createdAt: u.createdAt,
    signInLockedUntil,
  };
}

export function teamDto(t: TeamDoc) {
  return {
    id: t._id.toHexString(),
    name: t.name,
    slug: t.slug,
    description: t.description,
    createdAt: t.createdAt,
  };
}

export function projectDto(p: ProjectDoc) {
  return {
    id: p._id.toHexString(),
    teamId: p.teamId.toHexString(),
    name: p.name,
    slug: p.slug,
    description: p.description,
    ...projectLocales(p),
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}
