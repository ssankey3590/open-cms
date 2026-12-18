// Project permission model: a fixed catalog, WordPress-style default roles, and
// per-project overrides stored as differences from the defaults (see docs/design.md §3).
// Storing only grants/revokes means a permission added later picks up its default
// in every existing project without a data migration.

export const PERMISSION_GROUPS = [
  {
    label: 'Entries',
    permissions: [
      { key: 'entries.read', label: 'Read entries' },
      { key: 'entries.create', label: 'Create entries' },
      { key: 'entries.update.own', label: 'Edit own entries' },
      { key: 'entries.update.any', label: 'Edit any entry' },
      { key: 'entries.delete.own', label: 'Delete own entries' },
      { key: 'entries.delete.any', label: 'Delete any entry' },
      { key: 'entries.submit_review', label: 'Submit for review' },
      { key: 'entries.approve', label: 'Approve entries' },
      { key: 'entries.publish.own', label: 'Publish own entries' },
      { key: 'entries.publish.any', label: 'Publish any entry' },
      { key: 'entries.unpublish.own', label: 'Unpublish own entries' },
      { key: 'entries.unpublish.any', label: 'Unpublish any entry' },
      { key: 'exports.create', label: 'Generate PDF / Word exports' },
    ],
  },
  {
    label: 'Schema',
    permissions: [
      { key: 'content_types.manage', label: 'Manage content types' },
      { key: 'global_fields.manage', label: 'Manage global fields' },
      { key: 'reusable_blocks.manage', label: 'Manage reusable blocks' },
      { key: 'taxonomies.manage', label: 'Manage taxonomies' },
      { key: 'templates.manage', label: 'Manage document templates' },
    ],
  },
  {
    label: 'Assets',
    permissions: [
      { key: 'assets.upload', label: 'Upload assets' },
      { key: 'assets.delete.any', label: 'Delete any asset' },
    ],
  },
  {
    label: 'Delivery',
    permissions: [
      { key: 'environments.manage', label: 'Manage environments' },
      { key: 'tokens.manage', label: 'Manage API tokens' },
      { key: 'webhooks.manage', label: 'Manage webhooks' },
      { key: 'releases.manage', label: 'Manage releases' },
    ],
  },
  {
    label: 'Project',
    permissions: [
      { key: 'settings.manage', label: 'Edit project settings' },
      { key: 'members.manage', label: 'Manage members' },
      { key: 'audit.read', label: 'View audit log' },
      { key: 'roles.manage', label: 'Change role permissions' },
      { key: 'project.delete', label: 'Delete the project' },
    ],
  },
] as const;

export type Permission = (typeof PERMISSION_GROUPS)[number]['permissions'][number]['key'];

export const ALL_PERMISSIONS: readonly Permission[] = PERMISSION_GROUPS.flatMap(g => g.permissions.map(p => p.key));

// Only Project Owners hold these; they can't be granted to another role.
export const OWNER_ONLY_PERMISSIONS: readonly Permission[] = ['roles.manage', 'project.delete'];

export const PROJECT_ROLES = ['subscriber', 'contributor', 'author', 'editor', 'publisher', 'admin', 'owner'] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

// Roles whose permissions an Owner can customize. The owner role is fixed so a
// project can never lock itself out of its own settings.
export const CUSTOMIZABLE_ROLES = PROJECT_ROLES.filter((r): r is Exclude<ProjectRole, 'owner'> => r !== 'owner');
export type CustomizableRole = (typeof CUSTOMIZABLE_ROLES)[number];

export const ROLE_LABELS: Record<ProjectRole, string> = {
  subscriber: 'Subscriber',
  contributor: 'Contributor',
  author: 'Author',
  editor: 'Editor',
  publisher: 'Publisher',
  admin: 'Admin',
  owner: 'Owner',
};

const SUBSCRIBER: Permission[] = ['entries.read'];

const CONTRIBUTOR: Permission[] = [
  ...SUBSCRIBER,
  'entries.create',
  'entries.update.own',
  'entries.delete.own',
  'entries.submit_review',
  'exports.create',
];

const AUTHOR: Permission[] = [
  ...CONTRIBUTOR,
  'entries.publish.own',
  'entries.unpublish.own',
  'assets.upload',
];

const EDITOR: Permission[] = [
  ...CONTRIBUTOR,
  'entries.update.any',
  'entries.delete.any',
  'entries.approve',
  'assets.upload',
  'assets.delete.any',
];

const PUBLISHER: Permission[] = [
  ...EDITOR,
  'entries.publish.own',
  'entries.publish.any',
  'entries.unpublish.own',
  'entries.unpublish.any',
  'releases.manage',
];

const ADMIN: Permission[] = ALL_PERMISSIONS.filter(p => !OWNER_ONLY_PERMISSIONS.includes(p));

export const DEFAULT_ROLE_PERMISSIONS: Record<ProjectRole, readonly Permission[]> = {
  subscriber: SUBSCRIBER,
  contributor: CONTRIBUTOR,
  author: AUTHOR,
  editor: EDITOR,
  publisher: PUBLISHER,
  admin: ADMIN,
  owner: ALL_PERMISSIONS,
};

export interface RoleOverride {
  grant: Permission[];
  revoke: Permission[];
  // When set, the role's entry permissions (SCOPED_PERMISSIONS) apply only to entries
  // of these content types; entries of other types are read only. Unset: all types.
  contentTypes?: string[];
}

export type RoleOverrides = Partial<Record<CustomizableRole, RoleOverride>>;

export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && (ALL_PERMISSIONS as readonly string[]).includes(value);
}

export function isProjectRole(value: unknown): value is ProjectRole {
  return typeof value === 'string' && (PROJECT_ROLES as readonly string[]).includes(value);
}

// effective(role) = (defaults ∪ grant) − revoke. Owner-only permissions are never
// granted to other roles, even if an override somehow contains them.
export function effectivePermissions(role: ProjectRole, overrides: RoleOverrides = {}): Set<Permission> {
  const result = new Set<Permission>(DEFAULT_ROLE_PERMISSIONS[role]);
  if (role === 'owner') return result;

  const override = overrides[role];
  for (const p of override?.grant ?? []) {
    if (!OWNER_ONLY_PERMISSIONS.includes(p)) result.add(p);
  }
  for (const p of override?.revoke ?? []) result.delete(p);
  return result;
}

// The entry permissions a content type restriction limits. Reading and exporting
// aren't among them: outside its content types, a restricted role reads.
export const SCOPED_PERMISSIONS: readonly Permission[] = [
  'entries.create',
  'entries.update.own',
  'entries.update.any',
  'entries.delete.own',
  'entries.delete.any',
  'entries.submit_review',
  'entries.approve',
  'entries.publish.own',
  'entries.publish.any',
  'entries.unpublish.own',
  'entries.unpublish.any',
];

// The content types a role's entry permissions are limited to; null means all.
export function contentTypeScope(role: ProjectRole, overrides: RoleOverrides = {}): string[] | null {
  if (role === 'owner') return null;
  return overrides[role]?.contentTypes ?? null;
}

// The permissions that apply to entries of one content type.
export function permissionsForContentType(permissions: ReadonlySet<Permission>, scope: readonly string[] | null, contentType: string): Set<Permission> {
  if (!scope || scope.includes(contentType)) return new Set(permissions);
  return new Set([...permissions].filter(p => !SCOPED_PERMISSIONS.includes(p)));
}

// ── Custom roles ─────────────────────────────────────────────────────────────
// Project Owners can add named roles (e.g. "Legal Reviewer") next to the seven
// defaults. A custom role has no defaults: it stores its full permission set (never
// owner-only ones) and, optionally, the content types its entry permissions apply to.
// Members hold it as `custom:<uid>`; the uid is fixed when it's created, the name can change.

export const CUSTOM_ROLE_PREFIX = 'custom:';
export const MAX_CUSTOM_ROLES = 20;
export type CustomRoleKey = `custom:${string}`;
export type MemberRole = ProjectRole | CustomRoleKey;

export interface CustomRole {
  key: CustomRoleKey;
  name: string;
  permissions: Permission[];
  contentTypes?: string[];
}

export interface RoleSettings {
  roleOverrides?: RoleOverrides;
  customRoles?: CustomRole[];
}

export function isCustomRoleKey(value: unknown): value is CustomRoleKey {
  return typeof value === 'string' && value.startsWith(CUSTOM_ROLE_PREFIX) && value.length > CUSTOM_ROLE_PREFIX.length;
}

// A role a member can hold in this project: a default one, or one of its custom roles.
export function isMemberRole(value: unknown, settings: RoleSettings): value is MemberRole {
  return isProjectRole(value) || (isCustomRoleKey(value) && !!settings.customRoles?.some(r => r.key === value));
}

// What a member holding `role` may do. A custom role that no longer exists grants nothing.
export function rolePermissions(role: MemberRole, settings: RoleSettings): Set<Permission> {
  if (!isCustomRoleKey(role)) return effectivePermissions(role, settings.roleOverrides);
  const custom = settings.customRoles?.find(r => r.key === role);
  return new Set((custom?.permissions ?? []).filter(p => isPermission(p) && !OWNER_ONLY_PERMISSIONS.includes(p)));
}

// The content types `role`'s entry permissions are limited to; null means all.
export function roleContentTypes(role: MemberRole, settings: RoleSettings): string[] | null {
  if (!isCustomRoleKey(role)) return contentTypeScope(role, settings.roleOverrides);
  return settings.customRoles?.find(r => r.key === role)?.contentTypes ?? null;
}

export function roleName(role: MemberRole, settings: RoleSettings): string {
  if (!isCustomRoleKey(role)) return ROLE_LABELS[role];
  return settings.customRoles?.find(r => r.key === role)?.name ?? 'Removed role';
}

// Turns the permission set an Owner picked in the UI into the minimal override
// (what differs from the defaults). An empty override means "back to defaults".
export function diffFromDefaults(role: CustomizableRole, desired: Iterable<Permission>): RoleOverride {
  const wanted = new Set(desired);
  const defaults = new Set(DEFAULT_ROLE_PERMISSIONS[role]);
  return {
    grant: ALL_PERMISSIONS.filter(p => wanted.has(p) && !defaults.has(p)),
    revoke: ALL_PERMISSIONS.filter(p => !wanted.has(p) && defaults.has(p)),
  };
}