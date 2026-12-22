import { type ReactElement } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import type { Permission } from '@opencms/shared';
import AccountTreeOutlinedIcon from '@mui/icons-material/AccountTreeOutlined';
import AdminPanelSettingsOutlinedIcon from '@mui/icons-material/AdminPanelSettingsOutlined';
import ArticleOutlinedIcon from '@mui/icons-material/ArticleOutlined';
import CloudUploadOutlinedIcon from '@mui/icons-material/CloudUploadOutlined';
import DashboardOutlinedIcon from '@mui/icons-material/DashboardOutlined';
import GroupOutlinedIcon from '@mui/icons-material/GroupOutlined';
import HistoryOutlinedIcon from '@mui/icons-material/HistoryOutlined';
import PermMediaOutlinedIcon from '@mui/icons-material/PermMediaOutlined';
import SchemaOutlinedIcon from '@mui/icons-material/SchemaOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { AppShell } from '../../components/AppShell';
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

  const canReadSchemas = can('entries.read') || can('content_types.manage') || can('global_fields.manage') || can('taxonomies.manage');
  const tabs: { id: TabId; label: string; icon: ReactElement }[] = [
    { id: 'overview', label: 'Overview', icon: <DashboardOutlinedIcon fontSize="small" /> },
    ...(can('entries.read') ? [{ id: 'entries' as const, label: 'Entries', icon: <ArticleOutlinedIcon fontSize="small" /> }] : []),
    ...(can('entries.read') || can('assets.upload') ? [{ id: 'assets' as const, label: 'Assets', icon: <PermMediaOutlinedIcon fontSize="small" /> }] : []),
    ...(canReadSchemas ? [{ id: 'model' as const, label: 'Content model', icon: <SchemaOutlinedIcon fontSize="small" /> }] : []),
    ...(can('environments.manage') || can('tokens.manage') || can('webhooks.manage') ? [{ id: 'delivery' as const, label: 'Delivery', icon: <CloudUploadOutlinedIcon fontSize="small" /> }] : []),
    { id: 'members', label: 'Members', icon: <GroupOutlinedIcon fontSize="small" /> },
    { id: 'roles', label: 'Roles & permissions', icon: <AdminPanelSettingsOutlinedIcon fontSize="small" /> },
    ...(can('entries.read') || can('roles.manage') ? [{ id: 'workflow' as const, label: 'Workflow', icon: <AccountTreeOutlinedIcon fontSize="small" /> }] : []),
    ...(can('audit.read') ? [{ id: 'audit' as const, label: 'Audit log', icon: <HistoryOutlinedIcon fontSize="small" /> }] : []),
    ...(can('settings.manage') ? [{ id: 'settings' as const, label: 'Settings', icon: <SettingsOutlinedIcon fontSize="small" /> }] : []),
  ];

  const requested = params.get('tab') as TabId | null;
  const tab: TabId = tabs.some(t => t.id === requested) ? requested! : 'overview';
  const setTab = (id: TabId, extra?: Record<string, string>) => setParams(
    id === 'overview' ? {} : { tab: id, ...extra },
    { replace: true },
  );

  return (
    <AppShell breadcrumbs={[{ label: 'Teams', to: '/' }, ...(p.team ? [{ label: p.team.name, to: `/teams/${p.team.id}` }] : [])]}>
      <Box sx={{ mb: 2 }}>
        <Stack direction="row" spacing={1.25} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography variant="h4" component="h1">{p.name}</Typography>
          {a.role && <Chip size="small" label={a.roleName} />}
          {a.isTeamAdmin && (
            <Chip
              size="small"
              color="primary"
              variant="outlined"
              label={a.isOrgAdmin ? 'Org admin' : a.isTeamOwner ? 'Team owner' : 'Team admin'}
            />
          )}
        </Stack>
        {p.description && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>{p.description}</Typography>}
      </Box>

      <Tabs tabs={tabs} active={tab} onChange={setTab} sticky />

      {tab === 'overview' && <OverviewTab projectId={p.id} access={a} onNavigateTab={setTab} />}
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
