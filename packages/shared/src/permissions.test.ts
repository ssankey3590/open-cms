import { describe, expect, it } from 'vitest';
import {
  ALL_PERMISSIONS,
  CUSTOMIZABLE_ROLES,
  DEFAULT_ROLE_PERMISSIONS,
  PROJECT_ROLES,
  contentTypeScope,
  diffFromDefaults,
  effectivePermissions,
  isMemberRole,
  permissionsForContentType,
  roleContentTypes,
  roleName,
  rolePermissions,
  type Permission,
  type RoleSettings,
} from './permissions';

describe('permission catalog', () => {
  it('has no duplicate keys', () => {
    expect(new Set(ALL_PERMISSIONS).size).toBe(ALL_PERMISSIONS.length);
  });

  it('only references catalog permissions in the defaults', () => {
    for (const role of PROJECT_ROLES) {
      for (const p of DEFAULT_ROLE_PERMISSIONS[role]) expect(ALL_PERMISSIONS).toContain(p);
    }
  });

  it('gives roles.manage and project.delete to the owner only', () => {
    for (const role of PROJECT_ROLES) {
      expect(effectivePermissions(role).has('roles.manage')).toBe(role === 'owner');
      expect(effectivePermissions(role).has('project.delete')).toBe(role === 'owner');
    }
    expect(effectivePermissions('admin', { admin: { grant: ['project.delete'], revoke: [] } }).has('project.delete')).toBe(false);
  });

  it('gives the owner every permission', () => {
    expect([...effectivePermissions('owner')].sort()).toEqual([...ALL_PERMISSIONS].sort());
  });
});

describe('default role matrix', () => {
  const has = (role: (typeof PROJECT_ROLES)[number], p: Permission) => effectivePermissions(role).has(p);

  it('lets contributors write but not publish', () => {
    expect(has('contributor', 'entries.create')).toBe(true);
    expect(has('contributor', 'entries.submit_review')).toBe(true);
    expect(has('contributor', 'entries.publish.own')).toBe(false);
  });

  it('lets authors publish only their own entries', () => {
    expect(has('author', 'entries.publish.own')).toBe(true);
    expect(has('author', 'entries.publish.any')).toBe(false);
    expect(has('author', 'entries.update.any')).toBe(false);
  });

  it('lets editors manage any entry without publishing', () => {
    expect(has('editor', 'entries.update.any')).toBe(true);
    expect(has('editor', 'entries.approve')).toBe(true);
    expect(has('editor', 'entries.publish.any')).toBe(false);
  });

  it('lets publishers publish any entry', () => {
    expect(has('publisher', 'entries.publish.any')).toBe(true);
    expect(has('publisher', 'content_types.manage')).toBe(false);
  });

  it('lets publishers and up manage content releases', () => {
    expect(has('publisher', 'releases.manage')).toBe(true);
    expect(has('admin', 'releases.manage')).toBe(true);
    expect(has('editor', 'releases.manage')).toBe(false);
    expect(has('author', 'releases.manage')).toBe(false);
  });

  it('lets admins configure the project', () => {
    expect(has('admin', 'content_types.manage')).toBe(true);
    expect(has('admin', 'members.manage')).toBe(true);
  });

  it('keeps every role a superset of subscriber', () => {
    for (const role of PROJECT_ROLES) expect(has(role, 'entries.read')).toBe(true);
  });
});

describe('effectivePermissions with overrides', () => {
  it('applies grants and revokes', () => {
    const perms = effectivePermissions('editor', {
      editor: { grant: ['content_types.manage'], revoke: ['entries.delete.any'] },
    });
    expect(perms.has('content_types.manage')).toBe(true);
    expect(perms.has('entries.delete.any')).toBe(false);
    expect(perms.has('entries.update.any')).toBe(true);
  });

  it('ignores overrides for other roles', () => {
    const perms = effectivePermissions('author', { editor: { grant: ['content_types.manage'], revoke: [] } });
    expect(perms.has('content_types.manage')).toBe(false);
  });

  it('never grants owner-only permissions to other roles', () => {
    const perms = effectivePermissions('admin', { admin: { grant: ['roles.manage'], revoke: [] } });
    expect(perms.has('roles.manage')).toBe(false);
  });

  it('ignores any override for the owner role', () => {
    const overrides = { owner: { grant: [], revoke: ['roles.manage'] } } as never;
    expect(effectivePermissions('owner', overrides).has('roles.manage')).toBe(true);
  });
});

describe('diffFromDefaults', () => {
  it('returns an empty override when the selection matches the defaults', () => {
    for (const role of CUSTOMIZABLE_ROLES) {
      expect(diffFromDefaults(role, DEFAULT_ROLE_PERMISSIONS[role])).toEqual({ grant: [], revoke: [] });
    }
  });

  it('round-trips through effectivePermissions', () => {
    const desired: Permission[] = ['entries.read', 'entries.create', 'templates.manage'];
    const override = diffFromDefaults('contributor', desired);
    expect(override.grant).toEqual(['templates.manage']);
    expect([...effectivePermissions('contributor', { contributor: override })].sort()).toEqual([...desired].sort());
  });
});
describe('content type restrictions', () => {
  const overrides = { author: { grant: [], revoke: [], contentTypes: ['press_release'] } };

  it('apply to the role they are set on, never to owners', () => {
    expect(contentTypeScope('author', overrides)).toEqual(['press_release']);
    expect(contentTypeScope('editor', overrides)).toBeNull();
    expect(contentTypeScope('owner', { owner: overrides.author } as never)).toBeNull();
  });

  it('leave other content types read only', () => {
    const perms = effectivePermissions('author', overrides);
    const scope = contentTypeScope('author', overrides);
    expect(permissionsForContentType(perms, scope, 'press_release')).toEqual(perms);
    const elsewhere = permissionsForContentType(perms, scope, 'blog_post');
    expect([...elsewhere].sort()).toEqual(['assets.upload', 'entries.read', 'exports.create']);
    expect([...permissionsForContentType(perms, null, 'blog_post')]).toEqual([...perms]);
  });
});

describe('custom roles', () => {
  const settings: RoleSettings = {
    roleOverrides: { editor: { grant: [], revoke: ['entries.approve'] } },
    customRoles: [{ key: 'custom:legal', name: 'Legal Reviewer', permissions: ['entries.read', 'entries.approve', 'roles.manage'], contentTypes: ['contract'] }],
  };

  it('grant their own permissions, never owner-only ones', () => {
    expect([...rolePermissions('custom:legal', settings)]).toEqual(['entries.read', 'entries.approve']);
    expect(rolePermissions('custom:gone', settings).size).toBe(0);
    expect(rolePermissions('editor', settings).has('entries.approve')).toBe(false);
  });

  it('have their own content type restriction and name', () => {
    expect(roleContentTypes('custom:legal', settings)).toEqual(['contract']);
    expect(roleContentTypes('editor', settings)).toBeNull();
    expect([roleName('custom:legal', settings), roleName('editor', settings), roleName('custom:gone', settings)]).toEqual(['Legal Reviewer', 'Editor', 'Removed role']);
  });

  it('are roles of the project only while they exist', () => {
    expect(isMemberRole('custom:legal', settings)).toBe(true);
    expect(isMemberRole('custom:gone', settings)).toBe(false);
    expect(isMemberRole('owner', settings)).toBe(true);
    expect(isMemberRole('custom:', settings)).toBe(false);
  });
});
