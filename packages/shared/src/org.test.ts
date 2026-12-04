import { describe, expect, it } from 'vitest';
import { TEAM_ROLES, canSetTeamRole, isTeamAdmin, isTeamOwner } from './org';

describe('team roles', () => {
  it('give owners every admin right', () => {
    expect(isTeamAdmin('team_owner')).toBe(true);
    expect(isTeamAdmin('team_admin')).toBe(true);
    expect(isTeamAdmin('member')).toBe(false);
    expect(isTeamOwner('team_admin')).toBe(false);
  });

  it('leave owners to owners', () => {
    for (const current of [null, ...TEAM_ROLES]) {
      for (const next of [null, ...TEAM_ROLES]) expect(canSetTeamRole('team_owner', current, next)).toBe(true);
    }
    expect(canSetTeamRole('team_admin', null, 'member')).toBe(true);
    expect(canSetTeamRole('team_admin', 'member', 'team_admin')).toBe(true);
    expect(canSetTeamRole('team_admin', 'team_admin', null)).toBe(true);
    expect(canSetTeamRole('team_admin', null, 'team_owner')).toBe(false);
    expect(canSetTeamRole('team_admin', 'team_admin', 'team_owner')).toBe(false);
    expect(canSetTeamRole('team_admin', 'team_owner', 'member')).toBe(false);
    expect(canSetTeamRole('team_admin', 'team_owner', null)).toBe(false);
    expect(canSetTeamRole('member', null, 'member')).toBe(false);
  });
});
