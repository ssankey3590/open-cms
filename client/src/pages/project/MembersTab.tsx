import { useState, type SubmitEvent } from 'react';
import type { MemberRole } from '@opencms/shared';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Card, ErrorText, Loading, Muted } from '../../components/ui';
import { useAuth } from '../../contexts/AuthContext';
import type { Project, ProjectAccess, ProjectMember, RolesResponse, TeamMember } from '../../types/api';
import { api, errorMessage } from '../../utils/api';
import { useSubmitting } from '../../utils/useSubmitting';
import { useApi } from '../../utils/useApi';

interface Props {
  project: Project;
  access: ProjectAccess;
  onAccessChanged: () => void;
}

export function MembersTab({ project, access, onAccessChanged }: Props) {
  const { user: me } = useAuth();
  const members = useApi<ProjectMember[]>(`/projects/${project.id}/members`);
  // The default roles and the project's custom ones.
  const roles = useApi<RolesResponse>(`/projects/${project.id}/roles`);
  const [error, setError] = useState('');

  const canManage = access.permissions.includes('members.manage');
  // Mirrors canManageOwners on the server; the server still enforces it.
  const canManageOwners = access.role === 'owner' || access.isTeamAdmin;
  const assignable = (roles.data?.roles ?? []).filter(r => r.role !== 'owner' || canManageOwners).map(r => ({ role: r.role, name: r.name }));

  async function run(action: () => Promise<unknown>, affectsMe = false) {
    setError('');
    try {
      await action();
      members.reload();
      if (affectsMe) onAccessChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Stack spacing={3}>
      <Card title="Project members">
        {members.loading && <Loading />}
        <ErrorText>{members.error || error}</ErrorText>
        <Table>
          <TableBody>
            {members.data?.map(m => {
              const isMe = m.user.id === me?.id;
              const editable = canManage && (m.role !== 'owner' || canManageOwners);
              return (
                <TableRow key={m.user.id}>
                  <TableCell sx={{ px: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 500 }}>
                      {m.user.name} {isMe && <Box component="span" sx={{ color: 'text.disabled' }}>(you)</Box>}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">{m.user.email}</Typography>
                  </TableCell>
                  <TableCell align="right" sx={{ px: 0 }}>
                    <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end', alignItems: 'center' }}>
                      {editable ? (
                        <TextField
                          select
                          value={m.role}
                          onChange={e => run(() => api(`/projects/${project.id}/members/${m.user.id}`, 'PATCH', { role: e.target.value }), isMe)}
                          sx={{ minWidth: 160, textAlign: 'left' }}
                          slotProps={{ htmlInput: { 'aria-label': `Role for ${m.user.name}` } }}
                        >
                          {assignable.map(r => <MenuItem key={r.role} value={r.role}>{r.name}</MenuItem>)}
                        </TextField>
                      ) : (
                        <Chip size="small" label={m.roleName} />
                      )}
                      {(editable || isMe) && (
                        <Button
                          variant="outlined"
                          color="error"
                          onClick={() => confirm(isMe ? 'Leave this project?' : `Remove ${m.user.name} from this project?`) &&
                            run(() => api(`/projects/${project.id}/members/${m.user.id}`, 'DELETE'), isMe)}
                        >
                          {isMe ? 'Leave' : 'Remove'}
                        </Button>
                      )}
                    </Stack>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>

      {canManage && members.data && (
        <AddMember
          project={project}
          existing={new Set(members.data.map(m => m.user.id))}
          roles={assignable}
          onAdded={members.reload}
        />
      )}
    </Stack>
  );
}

// Candidates are the team's members who aren't on the project yet.
function AddMember({ project, existing, roles, onAdded }: { project: Project; existing: Set<string>; roles: { role: MemberRole; name: string }[]; onAdded: () => void }) {
  const team = useApi<TeamMember[]>(`/teams/${project.teamId}/members`);
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState<MemberRole>('contributor');
  const [error, setError] = useState('');
  const [busy, submit] = useSubmitting();

  const candidates = team.data?.filter(m => !existing.has(m.user.id)) ?? [];

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    await submit(async () => {
      setError('');
      try {
        await api(`/projects/${project.id}/members`, 'POST', { userId, role });
        setUserId('');
        onAdded();
      } catch (err) {
        setError(errorMessage(err));
      }
    });
  }

  return (
    <Card title="Add a member">
      {team.loading && <Loading />}
      {!team.loading && candidates.length === 0 ? (
        <Muted>Everyone on the team is already a member. A team admin can add more people to the team.</Muted>
      ) : (
        <Stack component="form" onSubmit={handleSubmit} direction="row" spacing={2} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField select label="Team member" value={userId} onChange={e => setUserId(e.target.value)} required sx={{ minWidth: 240 }}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">Choose…</MenuItem>
            {candidates.map(m => <MenuItem key={m.user.id} value={m.user.id}>{m.user.name} ({m.user.email})</MenuItem>)}
          </TextField>
          <TextField select label="Role" value={role} onChange={e => setRole(e.target.value as MemberRole)} sx={{ minWidth: 160 }}>
            {roles.map(r => <MenuItem key={r.role} value={r.role}>{r.name}</MenuItem>)}
          </TextField>
          <Button type="submit" variant="contained" disabled={busy || !userId}>Add</Button>
        </Stack>
      )}
      <ErrorText>{error || team.error}</ErrorText>
    </Card>
  );
}
