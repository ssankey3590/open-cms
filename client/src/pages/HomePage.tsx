import { useState, type SubmitEvent } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { TEAM_ROLE_NAMES, isTeamAdmin } from '@opencms/shared';
import AddIcon from '@mui/icons-material/Add';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import GroupsOutlinedIcon from '@mui/icons-material/GroupsOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Link from '@mui/material/Link';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { AppShell } from '../components/AppShell';
import { ProjectCard } from '../components/ProjectCard';
import { Card, EmptyState, ErrorText, Loading } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import type { Project, Team } from '../types/api';
import { api, errorMessage } from '../utils/api';
import { useApi } from '../utils/useApi';

export function HomePage() {
  const { user } = useAuth();
  const teams = useApi<Team[]>('/teams');

  return (
    <AppShell>
      <Box sx={{ mb: 3 }}>
        <Typography variant="h4" component="h1">Your teams</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          Choose a project to manage entries, content models, assets, and publishing.
        </Typography>
      </Box>

      <Stack spacing={3}>
        {teams.loading && <Loading />}
        <ErrorText>{teams.error}</ErrorText>
        {teams.data?.length === 0 && (
          <EmptyState icon={<GroupsOutlinedIcon fontSize="small" />}>
            You're not on any team yet. Ask an org admin or team admin to add you.
          </EmptyState>
        )}
        {teams.data?.map(team => <TeamCard key={team.id} team={team} />)}
        {user?.orgRole === 'org_admin' && <CreateTeam onCreated={teams.reload} />}
      </Stack>
    </AppShell>
  );
}

function TeamCard({ team }: { team: Team }) {
  const { user } = useAuth();
  const projects = useApi<Project[]>(`/teams/${team.id}/projects`);
  const inheritedRoleLabel = user?.orgRole === 'org_admin'
    ? 'Org admin'
    : team.myRole
      ? TEAM_ROLE_NAMES[team.myRole]
      : 'Team access';

  return (
    <Card
      title={
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <GroupsOutlinedIcon fontSize="small" sx={{ color: 'primary.main' }} aria-hidden="true" />
          <Link component={RouterLink} to={`/teams/${team.id}`} underline="hover" color="inherit">{team.name}</Link>
        </Stack>
      }
      actions={team.myRole && isTeamAdmin(team.myRole) && (
        <Chip
          size="small"
          color="primary"
          variant="outlined"
          label={user?.orgRole === 'org_admin' ? 'Org admin' : TEAM_ROLE_NAMES[team.myRole]}
        />
      )}
    >
      {team.description && <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{team.description}</Typography>}
      {projects.loading && <Loading />}
      <ErrorText>{projects.error}</ErrorText>
      {projects.data?.length === 0 && (
        <EmptyState icon={<FolderOutlinedIcon fontSize="small" />}>No projects you can access.</EmptyState>
      )}
      {projects.data && projects.data.length > 0 && (
        <Box
          sx={{
            display: 'grid',
            gap: 1.5,
            gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(3, 1fr)' },
          }}
        >
          {projects.data.map(p => <ProjectCard key={p.id} project={p} showDescription inheritedRoleLabel={inheritedRoleLabel} />)}
        </Box>
      )}
    </Card>
  );
}

function CreateTeam({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/teams', 'POST', { name, description });
      setName('');
      setDescription('');
      onCreated();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="New team">
      <Box component="form" onSubmit={handleSubmit} sx={{ display: 'grid', gap: 2, alignItems: 'center', gridTemplateColumns: { xs: '1fr', sm: '1fr 2fr auto' } }}>
        <TextField label="Name" value={name} onChange={e => setName(e.target.value)} required />
        <TextField label="Description" value={description} onChange={e => setDescription(e.target.value)} />
        <Button type="submit" variant="contained" startIcon={<AddIcon />} disabled={busy || !name.trim()}>Create team</Button>
      </Box>
      <Box sx={{ mt: 1 }}><ErrorText>{error}</ErrorText></Box>
    </Card>
  );
}
