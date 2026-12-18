import { OUTPUT_FORMAT_LABELS, ROLE_LABELS, isProjectRole, stageLabel, type OutputFormat, type WorkflowStage } from '@opencms/shared';
import type { AuditEntry } from '../types/api';

const entry = (d: Record<string, unknown>) => `entry "${d.title || 'Untitled'}"`;

export function describeAudit(e: AuditEntry): string {
  const d = e.details;
  // A custom role's key isn't for people: its name was recorded with the event.
  const role = (v: unknown, name?: unknown) => (isProjectRole(v) ? ROLE_LABELS[v] : typeof name === 'string' ? `"${name}"` : String(v));
  switch (e.action) {
    // Organization & user events
    case 'user.created': return `created user account "${d.email ?? d.name ?? e.target?.id ?? ''}"`;
    case 'user.updated': return `updated user account "${d.email ?? d.name ?? e.target?.id ?? ''}"`;
    case 'user.sign_in_unlocked': return 'unlocked sign-in for a user';
    case 'user.signed_out_everywhere': return `signed a user out of all sessions (${d.sessions ?? 0} ended)`;
    case 'user.password_reset': return `reset a user's password (${d.sessions ?? 0} sessions ended)`;
    case 'retention.changed': return 'updated data retention settings';
    // Team events
    case 'team.created': return 'created the team';
    case 'team.updated': return 'updated team settings';
    case 'team.deleted': return `deleted team "${d.name ?? e.target?.id ?? ''}"`;
    case 'team_member.added': return `added a team member as ${String(d.teamRole ?? 'member')}`;
    case 'team_member.role_changed': return `changed a team member's role from ${String(d.from ?? '')} to ${String(d.to ?? '')}`;
    case 'team_member.removed': return 'removed a team member';
    case 'library.exported': return `exported the team library (${d.items ?? 0} items)`;
    case 'library.imported': return `imported items into the team library`;
    case 'library.removed': return `removed "${d.title ?? e.target?.id ?? ''}" from the team library`;
    // Project events
    case 'project.created': return 'created the project';
    case 'project.updated': return 'updated project settings';
    case 'project.deleted': return `deleted project "${d.name ?? e.target?.id ?? ''}"`;
    case 'locales.updated': return `updated project languages (${((d.locales as string[]) ?? []).join(', ')})`;
    case 'member.added': return `added a member as ${role(d.role, d.roleName)}`;
    case 'member.role_changed': return `changed a member's role from ${role(d.from, d.fromName)} to ${role(d.to, d.toName)}`;
    case 'member.removed': return 'removed a member';
    case 'member.left': return 'left the project';
    case 'role.permissions_changed': {
      const target = e.target ? role(e.target.id, d.name) : 'a role';
      if (d.resetToDefaults) return `reset ${target} permissions to defaults`;
      const parts = [
        ...((d.granted as string[]) ?? []).map(p => `+${p}`),
        ...((d.revoked as string[]) ?? []).map(p => `−${p}`),
        ...('contentTypes' in d ? [d.contentTypes ? `entries of ${(d.contentTypes as string[]).join(', ')} only` : 'entries of all content types'] : []),
      ];
      return `changed ${target} permissions (${parts.join(', ')})`;
    }
    case 'role.created': return `created the role "${d.name}" (starting from ${d.from})`;
    case 'role.renamed': return `renamed the role "${d.from}" to "${d.to}"`;
    case 'role.deleted': return `deleted the role "${d.name}"`;
    case 'content_type.created': return `created content type "${e.target?.id}"`;
    case 'content_type.updated': return `changed content type "${e.target?.id}" (version ${d.version})`;
    case 'content_type.deleted': return `deleted content type "${e.target?.id}"`;
    case 'content_type.sections_updated': return `updated sections in content type "${e.target?.id}"`;
    case 'global_field.created': return `created global field "${e.target?.id}"`;
    case 'global_field.updated': return `changed global field "${e.target?.id}"`;
    case 'global_field.deleted': return `deleted global field "${e.target?.id}"`;
    case 'reusable_block.created': return `created reusable block "${e.target?.id}"`;
    case 'reusable_block.updated': return `changed reusable block "${e.target?.id}"`;
    case 'reusable_block.deleted': return `deleted reusable block "${e.target?.id}"`;
    case 'block_group.created': return `created block group "${e.target?.id}"`;
    case 'block_group.updated': return `changed block group "${e.target?.id}"`;
    case 'block_group.deleted': return `deleted block group "${e.target?.id}"`;
    case 'entry.created': return `created ${entry(d)}`;
    case 'entry.deleted': return d.forever ? `deleted ${entry(d)} forever` : `deleted ${entry(d)}`;
    case 'entry.trashed': return `moved ${entry(d)} to the Trash`;
    case 'entry.restored_from_trash': return `restored ${entry(d)} from the Trash`;
    case 'entry.purged': return `put ${entry(d)} in the Trash ${d.days} days ago; it has now been deleted for good`;
    case 'entry.restored': return `restored ${entry(d)} to version ${d.version}`;
    case 'entry.workflow_changed': {
      const from = d.from as WorkflowStage;
      const to = d.to as WorkflowStage;
      const fromName = String(d.fromName ?? stageLabel(from));
      const comment = d.comment ? ` (“${d.comment}”)` : '';
      if (d.byEdit) return `edited approved ${entry(d)}, returning it to draft`;
      if (to === 'in_review') return `submitted ${entry(d)} for review${comment}`;
      if (to === 'approved') return `approved ${entry(d)}${comment}`;
      if (to !== 'draft') return `sent ${entry(d)} to ${String(d.toName ?? stageLabel(to))}${comment}`;
      return `moved ${entry(d)} from ${fromName} back to draft${comment}`;
    }
    case 'workflow.changed': {
      const names = (d.to as string[] | undefined) ?? [];
      return names.length ? `set the workflow stages to ${names.map(n => `"${n}"`).join(', ')}` : 'removed the workflow stages of its own';
    }
    case 'entry.exported': return `exported ${entry(d)} as ${OUTPUT_FORMAT_LABELS[d.format as OutputFormat] ?? 'PDF'} with "${d.template}"`;
    case 'template.created': return `created document template "${d.name}"`;
    case 'template.updated': return `changed document template "${d.name}"`;
    case 'template.deleted': return `deleted document template "${d.name}"`;
    case 'blueprint.installed': return `added "${d.title}" from ${d.blueprint === 'boss' ? 'the built-in blueprints' : 'the team library'}`;
    case 'library.saved': return `saved "${d.title}" to the team library (version ${d.version})`;
    case 'entry.published': return `published ${entry(d)} (version ${d.version}) to ${(d.environments as string[]).join(', ')}`;
    case 'entry.unpublished': return `unpublished ${entry(d)} from ${(d.environments as string[]).join(', ')}`;
    case 'release.created': return `created release "${d.name}"`;
    case 'release.deleted': return `deleted release "${d.name}"`;
    case 'release.released': return `released "${d.name}" to ${d.environment}`;
    case 'environment.created': return `added the ${d.name} environment`;
    case 'environment.deleted': return `deleted the ${d.name} environment`;
    case 'token.created': return `created delivery token "${d.name}" for ${d.environment}`;
    case 'token.revoked': return `revoked delivery token "${d.name}"`;
    case 'webhook.created': return `added webhook "${d.name}"`;
    case 'webhook.updated': return `changed webhook "${d.name}"`;
    case 'webhook.deleted': return `deleted webhook "${d.name}"`;
    case 'webhook.secret_rotated': return `rotated the secret of webhook "${d.name}"`;
    case 'asset.uploaded': return `uploaded "${d.filename}"`;
    case 'asset.replaced': return `replaced a file with "${d.filename}"`;
    case 'asset.deleted': return `deleted "${d.filename}"`;
    case 'asset.moved': return d.to ? `moved "${d.filename}" to the folder "${d.to}"` : `took "${d.filename}" out of the folder "${d.from}"`;
    case 'asset_folder.created': return `made the folder "${d.name}"`;
    case 'asset_folder.renamed': return `renamed the folder "${d.from}" to "${d.to}"`;
    case 'asset_folder.deleted': return `deleted the folder "${d.name}"`;
    default: return e.action;
  }
}
