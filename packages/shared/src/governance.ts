// Shared governance & visibility helpers: audit log filtering/export, entry list sorting,
// publish-status filtering, and stale-published detection.
import { tableToCsv } from './tableExport';

export const AUDIT_EXPORT_FORMATS = ['csv', 'json'] as const;
export type AuditExportFormat = (typeof AUDIT_EXPORT_FORMATS)[number];

export const AUDIT_SCOPES = ['all', 'org', 'team', 'project'] as const;
export type AuditScope = (typeof AUDIT_SCOPES)[number];

export const AUDIT_PAGE_DEFAULT = 50;
export const AUDIT_PAGE_LIMIT_MAX = 200;
export const AUDIT_EXPORT_MAX = 5000;

export const AUDIT_ACTION_GROUPS: readonly { prefix: string; label: string }[] = [
  { prefix: 'entry', label: 'Entries' },
  { prefix: 'content_type', label: 'Content types' },
  { prefix: 'global_field', label: 'Global fields' },
  { prefix: 'reusable_block', label: 'Reusable blocks' },
  { prefix: 'block_group', label: 'Block groups' },
  { prefix: 'asset', label: 'Assets' },
  { prefix: 'asset_folder', label: 'Asset folders' },
  { prefix: 'template', label: 'Templates' },
  { prefix: 'release', label: 'Releases' },
  { prefix: 'workflow', label: 'Workflow' },
  { prefix: 'environment', label: 'Environments' },
  { prefix: 'token', label: 'Delivery tokens' },
  { prefix: 'webhook', label: 'Webhooks' },
  { prefix: 'member', label: 'Project members' },
  { prefix: 'role', label: 'Roles & permissions' },
  { prefix: 'locales', label: 'Languages' },
  { prefix: 'project', label: 'Project' },
  { prefix: 'team', label: 'Teams' },
  { prefix: 'team_member', label: 'Team members' },
  { prefix: 'library', label: 'Team library' },
  { prefix: 'blueprint', label: 'Blueprints' },
  { prefix: 'user', label: 'Users' },
  { prefix: 'retention', label: 'Data retention' },
];

export const AUDIT_TARGET_TYPES: readonly { value: string; label: string }[] = [
  { value: 'entry', label: 'Entry' },
  { value: 'content_type', label: 'Content type' },
  { value: 'global_field', label: 'Global field' },
  { value: 'reusable_block', label: 'Reusable block' },
  { value: 'block_group', label: 'Block group' },
  { value: 'asset', label: 'Asset' },
  { value: 'asset_folder', label: 'Asset folder' },
  { value: 'template', label: 'Template' },
  { value: 'release', label: 'Release' },
  { value: 'environment', label: 'Environment' },
  { value: 'token', label: 'Delivery token' },
  { value: 'webhook', label: 'Webhook' },
  { value: 'role', label: 'Role' },
  { value: 'user', label: 'User' },
  { value: 'team', label: 'Team' },
  { value: 'project', label: 'Project' },
];

export interface AuditExportRow {
  createdAt: string;
  scope?: 'org' | 'team' | 'project';
  teamName?: string;
  projectName?: string;
  action: string;
  actorName: string;
  actorEmail: string;
  targetType: string;
  targetId: string;
  details: Record<string, unknown>;
}

// Reuses tableToCsv so exports get UTF-8 BOM, CRLF line endings, RFC 4180 quoting,
// and leading-apostrophe formula-injection protection.
export function auditToCsv(rows: readonly AuditExportRow[], opts: { includeScope?: boolean } = {}): string {
  const header = opts.includeScope
    ? ['Time', 'Scope', 'Team', 'Project', 'Action', 'Actor', 'Actor email', 'Target type', 'Target ID', 'Details']
    : ['Time', 'Action', 'Actor', 'Actor email', 'Target type', 'Target ID', 'Details'];

  const body = rows.map(r => {
    const details = Object.keys(r.details).length ? JSON.stringify(r.details) : '';
    return opts.includeScope
      ? [r.createdAt, r.scope ?? '', r.teamName ?? '', r.projectName ?? '', r.action, r.actorName, r.actorEmail, r.targetType, r.targetId, details]
      : [r.createdAt, r.action, r.actorName, r.actorEmail, r.targetType, r.targetId, details];
  });

  return tableToCsv({ header, rows: body });
}

export const ENTRY_SORTS = [
  'updated_desc',
  'updated_asc',
  'title_asc',
  'title_desc',
  'created_desc',
  'created_asc',
] as const;
export type EntrySort = (typeof ENTRY_SORTS)[number];

export const ENTRY_SORT_LABELS: Record<EntrySort, string> = {
  updated_desc: 'Recently updated',
  updated_asc: 'Oldest updated',
  title_asc: 'Title (A–Z)',
  title_desc: 'Title (Z–A)',
  created_desc: 'Newest created',
  created_asc: 'Oldest created',
};

export const PUBLISH_STATUSES = ['published', 'unpublished', 'stale'] as const;
export type PublishStatus = (typeof PUBLISH_STATUSES)[number];

export const PUBLISH_STATUS_LABELS: Record<PublishStatus, string> = {
  published: 'Published',
  unpublished: 'Unpublished',
  stale: 'Has unpublished changes',
};

// Environments where the published copy is behind the current draft version.
export function staleEnvironments(
  entryVersion: number,
  published: readonly { environment: string; version: number }[],
): string[] {
  return published.filter(p => entryVersion > p.version).map(p => p.environment);
}

export function isStalePublished(
  entryVersion: number,
  published: readonly { environment: string; version: number }[],
): boolean {
  return published.some(p => entryVersion > p.version);
}
