import { useState, type ReactElement, type SubmitEvent } from 'react';
import { Link as RouterLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { TEAM_ROLES, TEAM_ROLE_NAMES, canSetTeamRole, isTeamAdmin, isTeamOwner, type TeamRole } from '@opencms/shared';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import GroupOutlinedIcon from '@mui/icons-material/GroupOutlined';
import LibraryBooksOutlinedIcon from '@mui/icons-material/LibraryBooksOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import ViewQuiltOutlinedIcon from '@mui/icons-material/ViewQuiltOutlined';
import Autocomplete from '@mui/material/Autocomplete';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Link from '@mui/material/Link';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { AppShell } from '../components/AppShell';
import { Card, CheckboxField, Dialog, EmptyState, ErrorText, Loading, Muted, Tabs } from '../components/ui';
import { visuallyHidden } from '../theme';
import type { BreakingChangesDetails, InvalidLibraryFileDetails, LibraryImportPreview, LibraryItem, Project, Team, TeamMember, TeamSection, User } from '../types/api';
import { ApiError, api, errorCode, errorMessage, uploadFile } from '../utils/api';
import { useSubmitting } from '../utils/useSubmitting';
import { useApi } from '../utils/useApi';
import { DeleteTeamDialog } from './DeleteTeamDialog';


type Tab = 'projects' | 'members' | 'sections' | 'library' | 'settings';
const TABS: { id: Tab; label: string; icon: ReactElement }[] = [
  { id: 'projects', label: 'Projects', icon: <FolderOutlinedIcon fontSize="small" /> },
  { id: 'members', label: 'Members', icon: <GroupOutlinedIcon fontSize="small" /> },
  { id: 'sections', label: 'Sections', icon: <ViewQuiltOutlinedIcon fontSize="small" /> },
  { id: 'library', label: 'Library', icon: <LibraryBooksOutlinedIcon fontSize="small" /> },
  { id: 'settings', label: 'Settings', icon: <SettingsOutlinedIcon fontSize="small" /> },
];

export function TeamPage() {
  const { teamId } = useParams<{ teamId: string }>();
  const team = useApi<Team>(`/teams/${teamId}`);
  // ?tab= opens a tab (the section builder links back to Sections).
  const [params] = useSearchParams();
  const [tab, setTab] = useState<Tab>(() => (TABS.find(t => t.id === params.get('tab'))?.id ?? 'projects'));

  if (team.loading) return <AppShell><Loading /></AppShell>;
  if (!team.data) return <AppShell><ErrorText>{team.error || 'Team not found'}</ErrorText></AppShell>;

  const myRole = team.data.myRole;
  const isAdmin = isTeamAdmin(myRole);
  // Settings only holds deleting the team for now, which is for team owners (org admins act as owners).
  const tabs = isTeamOwner(myRole) ? TABS : TABS.filter(t => t.id !== 'settings');
  const active = tabs.some(t => t.id === tab) ? tab : 'projects';
  return (
    <AppShell breadcrumbs={[{ label: 'Teams', to: '/' }]}>
      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', mb: 0.5 }}>
        <Typography variant="h4" component="h1">{team.data.name}</Typography>
        {myRole && isAdmin && <Chip size="small" color="primary" variant="outlined" label={TEAM_ROLE_NAMES[myRole]} />}
      </Stack>
      {team.data.description && <Typography color="text.secondary" sx={{ mb: 2 }}>{team.data.description}</Typography>}

      <Tabs tabs={tabs} active={active} onChange={setTab} />
      {active === 'projects' && <TeamProjects teamId={team.data.id} isAdmin={isAdmin} />}
      {active === 'members' && <TeamMembers teamId={team.data.id} myRole={myRole} />}
      {active === 'sections' && <TeamSections teamId={team.data.id} isAdmin={isAdmin} />}
      {active === 'library' && <TeamLibrary teamId={team.data.id} isAdmin={isAdmin} />}
      {active === 'settings' && <TeamSettings team={team.data} />}
    </AppShell>
  );
}

function TeamSettings({ team }: { team: Team }) {
  const [deleting, setDeleting] = useState(false);
  return (
    <Card title="Delete team">
      <Muted>
        Deletes the team and everything in it: all its projects with their entries, content types, templates, assets
        and files, and the team's sections and library. It can't be undone.
      </Muted>
      <Button color="error" variant="outlined" onClick={() => setDeleting(true)} sx={{ mt: 2 }}>Delete team</Button>
      {deleting && <DeleteTeamDialog team={team} onClose={() => setDeleting(false)} />}
    </Card>
  );
}

function TeamProjects({ teamId, isAdmin }: { teamId: string; isAdmin: boolean }) {
  const projects = useApi<Project[]>(`/teams/${teamId}/projects`);
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  async function handleCreate(e: SubmitEvent) {
    e.preventDefault();
    setError('');
    try {
      await api(`/teams/${teamId}/projects`, 'POST', { name });
      setName('');
      projects.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Stack spacing={3}>
      <Card title="Projects">
        {projects.loading && <Loading />}
        <ErrorText>{projects.error}</ErrorText>
        {projects.data?.length === 0 && <EmptyState icon={<FolderOutlinedIcon fontSize="small" />}>No projects you can access.</EmptyState>}
        {projects.data && projects.data.length > 0 && (
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(3, 1fr)' } }}>
            {projects.data.map(p => (
              <Paper
                key={p.id}
                variant="outlined"
                sx={{
                  p: 2,
                  borderRadius: 2.5,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 1.25,
                  transition: 'border-color 150ms ease, background-color 150ms ease',
                  '&:hover': {
                    borderColor: 'primary.main',
                    bgcolor: 'action.hover',
                    '& .project-arrow': { opacity: 1, transform: 'translateX(2px)' },
                  },
                }}
              >
                <Stack direction="row" spacing={1.25} sx={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
                  <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center', minWidth: 0 }}>
                    <Box
                      aria-hidden="true"
                      sx={{
                        width: 34,
                        height: 34,
                        borderRadius: 2,
                        bgcolor: 'action.selected',
                        color: 'primary.main',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <FolderOutlinedIcon fontSize="small" />
                    </Box>
                    <Box sx={{ minWidth: 0 }}>
                      <Link
                        component={RouterLink}
                        to={`/projects/${p.id}`}
                        underline="hover"
                        color="text.primary"
                        sx={{ fontWeight: 600, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                      >
                        {p.name}
                      </Link>
                      <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace', display: 'block' }} noWrap>{p.slug}</Typography>
                    </Box>
                  </Stack>
                  <ArrowForwardIcon
                    className="project-arrow"
                    aria-hidden="true"
                    sx={{ fontSize: 16, color: 'text.secondary', opacity: 0.45, mt: 0.5, transition: 'opacity 150ms ease, transform 150ms ease' }}
                  />
                </Stack>
                <Box sx={{ mt: 'auto', pt: 0.5 }}>
                  {p.myRole ? <Chip size="small" label={p.myRoleName} /> : <Chip size="small" color="primary" variant="outlined" label="Oversight" />}
                </Box>
              </Paper>
            ))}
          </Box>
        )}
      </Card>

      {isAdmin && (
        <Card title="New project">
          <Stack component="form" onSubmit={handleCreate} direction="row" spacing={1.5} sx={{ alignItems: 'center', mb: 1.5 }}>
            <TextField label="Name" value={name} onChange={e => setName(e.target.value)} required />
            <Button type="submit" variant="contained" disabled={!name.trim()}>Create project</Button>
          </Stack>
          <Muted>You'll be the owner. Appoint other owners from the project's Members tab.</Muted>
          <ErrorText>{error}</ErrorText>
        </Card>
      )}
    </Stack>
  );
}

function TeamMembers({ teamId, myRole }: { teamId: string; myRole: TeamRole | undefined }) {
  const members = useApi<TeamMember[]>(`/teams/${teamId}/members`);
  const isAdmin = isTeamAdmin(myRole);
  const [error, setError] = useState('');

  async function run(action: () => Promise<unknown>) {
    setError('');
    try {
      await action();
      members.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Card title="Members">
      {members.loading && <Loading />}
      <ErrorText>{members.error || error}</ErrorText>
      <Table>
        <TableBody>
          {members.data?.map(m => (
            <TableRow key={m.user.id}>
              <TableCell sx={{ px: 0 }}>
                <Typography variant="body2" sx={{ fontWeight: 500 }}>{m.user.name}</Typography>
                <Typography variant="body2" color="text.secondary">{m.user.email}</Typography>
              </TableCell>
              <TableCell align="right" sx={{ px: 0 }}>
                {/* Team admins manage admins and members; owners are left to owners. */}
                {canSetTeamRole(myRole, m.teamRole, null) ? (
                  <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end', alignItems: 'center' }}>
                    <TextField
                      select
                      value={m.teamRole}
                      onChange={e => run(() => api(`/teams/${teamId}/members/${m.user.id}`, 'PATCH', { teamRole: e.target.value }))}
                      sx={{ minWidth: 140, textAlign: 'left' }}
                      slotProps={{ htmlInput: { 'aria-label': `Team role for ${m.user.name}` } }}
                    >
                      {TEAM_ROLES.map(r => (
                        <MenuItem key={r} value={r} disabled={!canSetTeamRole(myRole, m.teamRole, r)}>{TEAM_ROLE_NAMES[r]}</MenuItem>
                      ))}
                    </TextField>
                    <Button
                      variant="outlined"
                      color="error"
                      onClick={() => confirm(`Remove ${m.user.name} from the team and all its projects?`) &&
                        run(() => api(`/teams/${teamId}/members/${m.user.id}`, 'DELETE'))}
                    >
                      Remove
                    </Button>
                  </Stack>
                ) : (
                  <Chip size="small" label={TEAM_ROLE_NAMES[m.teamRole]} />
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      {isAdmin && members.data && (
        <AddTeamMember
          memberIds={new Set(members.data.map(m => m.user.id))}
          onAdd={user => run(() => api(`/teams/${teamId}/members`, 'POST', { userId: user.id }))}
        />
      )}
    </Card>
  );
}

// Picks someone from the organization's users who isn't on the team yet.
function AddTeamMember({ memberIds, onAdd }: { memberIds: Set<string>; onAdd: (user: User) => Promise<void> }) {
  const directory = useApi<User[]>('/users/directory');
  const [picked, setPicked] = useState<User | null>(null);
  const [busy, submit] = useSubmitting();
  const options = (directory.data ?? []).filter(u => !memberIds.has(u.id));

  async function handleAdd(e: SubmitEvent) {
    e.preventDefault();
    if (!picked) return;
    await submit(async () => {
      await onAdd(picked);
      setPicked(null);
    });
  }

  return (
    <Stack component="form" onSubmit={handleAdd} direction="row" spacing={1.5} sx={{ alignItems: 'center', mt: 2, pt: 2 }}>
      <Autocomplete
        options={options}
        value={picked}
        onChange={(_, user) => setPicked(user)}
        getOptionLabel={u => `${u.name} (${u.email})`}
        isOptionEqualToValue={(a, b) => a.id === b.id}
        loading={directory.loading}
        noOptionsText={directory.data ? 'Everyone in the organization is on this team' : 'No people found'}
        sx={{ minWidth: 320 }}
        renderInput={params => <TextField {...params} label="Add a member" placeholder="Search by name or email" />}
      />
      <Button type="submit" variant="contained" disabled={busy || !picked}>Add member</Button>
      <ErrorText>{directory.error}</ErrorText>
    </Stack>
  );
}

// Content types and global fields saved for the team's projects. Saving happens in a
// project's content model; projects add items from their Blueprints list.
// The page types of flexible documents, shared by all the team's projects.
function TeamSections({ teamId, isAdmin }: { teamId: string; isAdmin: boolean }) {
  const sections = useApi<TeamSection[]>(`/teams/${teamId}/sections`);
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');

  async function handleCreate(e: SubmitEvent) {
    e.preventDefault();
    setError('');
    try {
      const created = await api<TeamSection>(`/teams/${teamId}/sections`, 'POST', { title });
      navigate(`/teams/${teamId}/sections/${created.uid}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Stack spacing={3}>
      <Card title="Sections">
        <Muted>
          Writers add pages to flexible documents as they write, each page one of these sections. A content type becomes flexible
          with a modular blocks field set to use the team’s sections; changes here reach those content types in all the team’s projects.
        </Muted>
        {sections.loading && <Loading />}
        <ErrorText>{sections.error}</ErrorText>
        {sections.data?.length === 0 && <Muted>No sections yet.</Muted>}
        <List disablePadding>
          {sections.data?.map(s => (
            <ListItem key={s.uid} divider disableGutters sx={{ display: 'block' }}>
              <Link component={RouterLink} to={`/teams/${teamId}/sections/${s.uid}`} sx={{ fontWeight: 500 }}>{s.title}</Link>
              <Typography component="span" variant="caption" color="text.secondary" sx={{ mx: 1 }}>{s.uid}</Typography>
              {s.description && <Typography variant="body2" color="text.secondary">{s.description}</Typography>}
              <Typography variant="caption" color="text.secondary" component="p">
                {s.fields.length} field{s.fields.length === 1 ? '' : 's'} · v{s.version}
              </Typography>
            </ListItem>
          ))}
        </List>
      </Card>
      {isAdmin && (
        <Card title="New section">
          <Box component="form" onSubmit={handleCreate}>
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
              <TextField label="Section name" value={title} onChange={e => setTitle(e.target.value)} required sx={{ minWidth: 240 }} />
              <Button type="submit" variant="contained">Create section</Button>
            </Stack>
            <ErrorText>{error}</ErrorText>
          </Box>
        </Card>
      )}
    </Stack>
  );
}

function TeamLibrary({ teamId, isAdmin }: { teamId: string; isAdmin: boolean }) {
  const library = useApi<LibraryItem[]>(`/teams/${teamId}/library`);
  const [error, setError] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const [done, setDone] = useState('');
  // A library file being imported: its parsed content, the preview, the items picked, and
  // (once the server asks) the changes to existing pages that importing sections would make.
  const [importing, setImporting] = useState<{
    file: { items: { kind: string; uid: string }[] }; preview: LibraryImportPreview; picked: Set<string>; breaking?: BreakingChangesDetails;
  } | null>(null);

  // The file goes as text, so a large one isn't held to the 1 MB limit for JSON requests.
  const send = <T,>(path: string, file: unknown) =>
    uploadFile<T>(`/teams/${teamId}/library/${path}`, new File([JSON.stringify(file)], 'library.json', { type: 'text/plain' }));
  const fail = (err: unknown) => {
    setError(errorMessage(err));
    if (errorCode(err) === 'invalid_library_file') {
      setProblems(((err as ApiError).details as InvalidLibraryFileDetails).errors.map(e => `${e.item}: ${e.message}`));
    }
  };

  async function chooseFile(f: File) {
    setError('');
    setProblems([]);
    setDone('');
    let file: { items: { kind: string; uid: string }[] };
    try {
      file = JSON.parse(await f.text());
    } catch {
      setError('This isn’t a team library file (it isn’t JSON)');
      return;
    }
    try {
      const preview = await send<LibraryImportPreview>('import/preview', file);
      setImporting({ file, preview, picked: new Set(preview.items.filter(i => i.status !== 'same').map(i => i.key)) });
    } catch (err) {
      fail(err);
    }
  }

  async function runImport() {
    if (!importing) return;
    const { file, preview, picked, breaking } = importing;
    try {
      // Only the picked items: the server imports whatever the file holds.
      await send(breaking ? 'import?acknowledgeBreakingChanges=true' : 'import', { ...file, items: file.items.filter(i => picked.has(`${i.kind}:${i.uid}`)) });
      const added = preview.items.filter(i => picked.has(i.key) && i.status === 'new').length;
      setDone(`Imported ${picked.size} item${picked.size === 1 ? '' : 's'}: ${added} added, ${picked.size - added} replaced.`);
      setImporting(null);
      library.reload();
    } catch (err) {
      // Sections that would change existing pages: show what changes, then import on a second click.
      if (errorCode(err) === 'breaking_changes') {
        setImporting({ ...importing, breaking: (err as ApiError).details as BreakingChangesDetails });
        return;
      }
      setImporting(null);
      fail(err);
    }
  }

  async function remove(item: LibraryItem) {
    if (!confirm(`Remove "${item.title}" from the team library? Projects that added it keep their copy.`)) return;
    setError('');
    try {
      await api(`/teams/${teamId}/library/${item.id}`, 'DELETE');
      library.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const STATUS = { new: 'New', changed: 'Replaces the team’s copy', same: 'Already the same' } as const;
  const KIND = { content_type: 'content type', global_field: 'global field', section: 'section' } as const;
  return (
    <Card
      title="Team library"
      actions={
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Button variant="text" href={`/api/teams/${teamId}/library/export`} download>Export</Button>
          {isAdmin && (
            <Button variant="outlined" component="label">
              Import…
              <Box component="input" type="file" accept=".json,application/json" sx={visuallyHidden} aria-label="Library file to import"
                onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void chooseFile(f); }} />
            </Button>
          )}
        </Stack>
      }
    >
      <Muted>
        Export the library and the team’s sections to a file to share them with a team in another installation; import a file someone
        sent you. Imported sections reach the flexible documents of all the team’s projects.
      </Muted>
      {library.loading && <Loading />}
      {done && <Typography role="status" variant="body2" color="success.main" sx={{ mt: 1 }}>{done}</Typography>}
      <Box role={error ? 'alert' : undefined} sx={{ mt: 1 }}>
        <ErrorText>{error || library.error}</ErrorText>
        {problems.length > 0 && (
          <Typography component="ul" variant="body2" color="error" sx={{ mt: 0.5, mb: 0, pl: 2.5 }}>{problems.map(p => <li key={p}>{p}</li>)}</Typography>
        )}
      </Box>
      {importing && (
        <Dialog
          open
          title={`Import from ${importing.preview.team ?? 'a library file'}`}
          onClose={() => setImporting(null)}
          actions={<>
            <Button variant="outlined" onClick={() => setImporting(null)}>Cancel</Button>
            <Button variant="contained" disabled={importing.picked.size === 0} onClick={() => void runImport()}>
              {importing.breaking ? 'Import anyway' : `Import ${importing.picked.size}`}
            </Button>
          </>}
        >
          {importing.preview.exportedAt && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>Exported {new Date(importing.preview.exportedAt).toLocaleString()}.</Typography>
          )}
          <Stack component="ul" spacing={0.5} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {importing.preview.items.map(row => (
              <li key={row.key}>
                <CheckboxField
                  label={`${row.title} (${KIND[row.kind]} ${row.uid}): ${STATUS[row.status]}${row.current && row.status === 'changed' ? `, v${row.current.version}` : ''}`}
                  checked={importing.picked.has(row.key)}
                  disabled={row.status === 'same'}
                  onChange={e => {
                    const picked = new Set(importing.picked);
                    if (e.target.checked) picked.add(row.key); else picked.delete(row.key);
                    // A different selection makes different changes: the server checks again.
                    setImporting({ ...importing, picked, breaking: undefined });
                  }}
                />
              </li>
            ))}
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
            Replacing a content type or global field changes the library only: projects that already added it keep their copy.
            New and replaced sections reach the flexible documents of all the team’s projects at once.
          </Typography>
          {importing.breaking && (
            <Box role="alert" sx={{ mt: 1.5 }}>
              <Typography variant="body2" color="warning.main">
                These section changes could hide values on existing pages or make them invalid
                {importing.breaking.usedBy?.length ? ` (in ${importing.breaking.usedBy.map(u => u.title).join(', ')})` : ''}:
              </Typography>
              <Typography component="ul" variant="body2" sx={{ mt: 0.5, mb: 0, pl: 2.5 }}>
                {importing.breaking.changes.map((c, i) => <li key={i}><strong>{c.path}</strong>: {c.message}</li>)}
              </Typography>
            </Box>
          )}
        </Dialog>
      )}
      {library.data?.length === 0 && (
        <Muted>Nothing saved yet. Team admins save a content type or global field from its page in a project; the team's other projects can then add a copy.</Muted>
      )}
      <List disablePadding>
        {library.data?.map(item => (
          <ListItem
            key={item.id}
            divider
            disableGutters
            sx={isAdmin ? { pr: 12 } : undefined}
            secondaryAction={isAdmin && <Button variant="outlined" color="error" aria-label={`Remove ${item.title}`} onClick={() => void remove(item)}>Remove</Button>}
          >
            <Box>
              <Typography component="span" sx={{ fontWeight: 500 }}>{item.title}</Typography>
              <Typography component="span" variant="caption" color="text.secondary" sx={{ mx: 1 }}>{item.uid}</Typography>
              <Chip size="small" label={item.kind === 'content_type' ? 'Content type' : 'Global field'} />
              {item.description && <Typography variant="body2" color="text.secondary">{item.description}</Typography>}
              <Typography variant="caption" color="text.secondary" component="p">
                {count(item.fieldCount, 'field')}
                {item.kind === 'content_type' && ` · ${count(item.templateCount, 'template')} · ${count(item.globalFieldCount, 'global field')}`}
                {' · '}v{item.version}{item.sourceProject && ` from ${item.sourceProject}`}
                {item.importedFrom && ` (imported${item.importedFrom.team ? ` from ${item.importedFrom.team}` : ''} ${new Date(item.importedFrom.at).toLocaleDateString()})`}
                {item.updatedBy && ` · saved by ${item.updatedBy}`} on {new Date(item.updatedAt).toLocaleDateString()}
              </Typography>
            </Box>
          </ListItem>
        ))}
      </List>
    </Card>
  );
}
