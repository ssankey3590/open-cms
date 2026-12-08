import { useParams, useSearchParams } from 'react-router-dom';
import type { Permission } from '@opencms/shared';
import { AppShell } from '../../components/AppShell';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { ErrorText, Loading, Tabs } from '../../components/ui';
import type { Project, ProjectAccess } from '../../types/api';
import { useApi } from '../../utils/useApi';
import { OverviewTab } from './OverviewTab';
import { MembersTab } from './MembersTab';
import { RolesTab } from './RolesTab';
import { AuditTab } from './AuditTab';
import { WorkflowTab } from './WorkflowTab';
import { SettingsTab } from './SettingsTab';
import { ContentModelTab } from './ContentModelTab';
import { EntriesTab } from './EntriesTab';
import { DeliveryTab } from './DeliveryTab';
import { AssetsTab } from './AssetsTab';

type TabId = 'overview' | 'entries' | 'assets' | 'model' | 'delivery' | 'members' | 'roles' | 'workflow' | 'audit' | 'settings';

export function ProjectPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const project = useApi<Project>(`/projects/${projectId}`);
  const access = useApi<ProjectAccess>(`/projects/${projectId}/me`);
  // In the URL so the schema builder can link back to a tab.
  const [params, setParams] = useSearchParams();

  // Only before the first load: a reload (after saving settings) keeps the page, and its tab's state, in place.
  if ((project.loading && !project.data) || (access.loading && !access.data)) return <AppShell><Loading /></AppShell>;
  if (!project.data || !access.data) {
    return <AppShell><ErrorText>{project.error || access.error || 'Project not found'}</ErrorText></AppShell>;
  }

  const p = project.data;
  const a = access.data;
  const can = (perm: Permission) => a.permissions.includes(perm);
  // Leaving the project or a role change can change what the caller may see.
  const refreshAccess = () => { access.reload(); project.reload(); };

  const canReadSchemas = can('entries.read') || can('content_types.manage') || can('global_fields.manage');
  const tabs: { id: TabId; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    ...(can('entries.read') ? [{ id: 'entries' as const, label: 'Entries' }] : []),
    ...(can('entries.read') || can('assets.upload') ? [{ id: 'assets' as const, label: 'Assets' }] : []),
    ...(canReadSchemas ? [{ id: 'model' as const, label: 'Content model' }] : []),
    ...(can('environments.manage') || can('tokens.manage') || can('webhooks.manage') ? [{ id: 'delivery' as const, label: 'Delivery' }] : []),
    { id: 'members', label: 'Members' },
    { id: 'roles', label: 'Roles & permissions' },
    ...(can('entries.read') || can('roles.manage') ? [{ id: 'workflow' as const, label: 'Workflow' }] : []),
    ...(can('audit.read') ? [{ id: 'audit' as const, label: 'Audit log' }] : []),
    ...(can('settings.manage') ? [{ id: 'settings' as const, label: 'Settings' }] : []),
  ];

  const requested = params.get('tab') as TabId | null;
  const tab: TabId = tabs.some(t => t.id === requested) ? requested! : 'overview';
  const setTab = (id: TabId) => setParams(id === 'overview' ? {} : { tab: id }, { replace: true });

  return (
    <AppShell breadcrumbs={[{ label: 'Teams', to: '/' }, ...(p.team ? [{ label: p.team.name, to: `/teams/${p.team.id}` }] : [])]}>
      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', mb: 0.5 }}>
        <Typography variant="h4" component="h1">{p.name}</Typography>
        {a.role && <Chip size="small" label={a.roleName} />}
        {a.isTeamAdmin && <Chip size="small" color="primary" variant="outlined" label="Team admin" />}
      </Stack>
      {p.description && <Typography color="text.secondary" sx={{ mb: 2 }}>{p.description}</Typography>}

      <Tabs tabs={tabs} active={tab} onChange={setTab} />

      {tab === 'overview' && <OverviewTab projectId={p.id} access={a} />}
      {tab === 'entries' && <EntriesTab projectId={p.id} access={a} locales={p.locales} defaultLocale={p.defaultLocale} />}
      {tab === 'assets' && <AssetsTab projectId={p.id} access={a} />}
      {tab === 'model' && <ContentModelTab projectId={p.id} access={a} />}
      {tab === 'delivery' && <DeliveryTab projectId={p.id} access={a} />}
      {tab === 'members' && <MembersTab project={p} access={a} onAccessChanged={refreshAccess} />}
      {tab === 'roles' && <RolesTab projectId={p.id} canEdit={can('roles.manage')} onChanged={access.reload} />}
      {tab === 'workflow' && <WorkflowTab projectId={p.id} />}
      {tab === 'audit' && <AuditTab projectId={p.id} />}
      {tab === 'settings' && <SettingsTab project={p} canDelete={can('project.delete')} onSaved={project.reload} />}
    </AppShell>
  );
}
