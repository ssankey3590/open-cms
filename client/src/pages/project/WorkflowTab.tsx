import { useState } from 'react';
import { MAX_WORKFLOW_STAGES, workflowStagesProblem, type MemberRole } from '@opencms/shared';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import Autocomplete from '@mui/material/Autocomplete';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Card, Dialog, ErrorText, Loading, Muted } from '../../components/ui';
import { visuallyHidden } from '../../theme';
import type { RolesResponse, WorkflowPage, WorkflowStageInfo } from '../../types/api';
import { api, errorMessage } from '../../utils/api';
import { useApi } from '../../utils/useApi';
import { stageColor } from '../entries/stages';

type StageDraft = { key?: string; name: string; enter: MemberRole[]; leave: MemberRole[] };
const draftOf = (s: WorkflowStageInfo): StageDraft => ({ key: s.key, name: s.name, enter: s.enter, leave: s.leave });

// The project's workflow: Draft, In review, its own review stages, Approved. Owners add,
// change, reorder and remove its own stages; every change saves the whole list with the
// version it started from (someone else's change meanwhile is a 409).
export function WorkflowTab({ projectId }: { projectId: string }) {
  const workflow = useApi<WorkflowPage>(`/projects/${projectId}/workflow`);
  const roles = useApi<RolesResponse>(`/projects/${projectId}/roles`);
  const [editing, setEditing] = useState<{ index: number | null; draft: StageDraft } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (workflow.loading && !workflow.data) return <Loading />;
  if (!workflow.data) return <ErrorText>{workflow.error}</ErrorText>;
  const page = workflow.data;
  const canManage = page.canManage;
  const roleChoices = (roles.data?.roles ?? []).filter(r => r.role !== 'owner');
  const roleNames = new Map(roleChoices.map(r => [r.role, r.name]));

  async function save(stages: StageDraft[]): Promise<boolean> {
    setBusy(true);
    setError('');
    try {
      workflow.setData(await api<WorkflowPage>(`/projects/${projectId}/workflow`, 'PUT', { stages, version: page.version }));
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const current = page.stages.map(draftOf);
  const move = (i: number, by: number) => {
    const next = [...current];
    const [s] = next.splice(i, 1);
    next.splice(i + by, 0, s!);
    void save(next);
  };

  return (
    <Card
      title="Workflow stages"
      actions={canManage && (
        <Button variant="contained" disabled={busy || page.stages.length >= MAX_WORKFLOW_STAGES} onClick={() => setEditing({ index: null, draft: { name: '', enter: ['editor'], leave: ['editor'] } })}>
          Add stage
        </Button>
      )}
    >
      <Stack direction="row" spacing={1} useFlexGap aria-label="Workflow" sx={{ flexWrap: 'wrap', alignItems: 'center', mb: 2 }}>
        {page.workflow.map((s, i) => (
          <Stack key={s.stage} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            {i > 0 && <Typography color="text.secondary" aria-hidden>→</Typography>}
            <Chip size="small" color={stageColor(s.stage)} label={s.name} />
          </Stack>
        ))}
      </Stack>
      <Muted>
        Entries go through every stage in order. Each of the project’s own stages says which roles may move entries into it, and which may
        move them out of it: on to the next stage, or back to draft. Owners always may.
      </Muted>
      {page.stages.length === 0
        ? <Typography sx={{ mt: 2 }}>No stages of its own yet: an entry in review is approved straight away.</Typography>
        : (
          <TableContainer sx={{ mt: 2 }}>
            <Table size="small" aria-label="Workflow stages">
              <TableHead>
                <TableRow>
                  <TableCell>Stage</TableCell>
                  <TableCell>Moved in by</TableCell>
                  <TableCell>Moved out by</TableCell>
                  <TableCell align="right">Entries</TableCell>
                  {canManage && <TableCell align="right"><Box component="span" sx={visuallyHidden}>Actions</Box></TableCell>}
                </TableRow>
              </TableHead>
              <TableBody>
                {page.stages.map((s, i) => (
                  <TableRow key={s.key}>
                    <TableCell sx={{ fontWeight: 500 }}>{s.name}</TableCell>
                    <TableCell>{['Owners', ...s.enterNames].join(', ')}</TableCell>
                    <TableCell>{['Owners', ...s.leaveNames].join(', ')}</TableCell>
                    <TableCell align="right">{s.entries}</TableCell>
                    {canManage && (
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <IconButton size="small" aria-label={`Move ${s.name} earlier`} disabled={busy || i === 0} onClick={() => move(i, -1)}><ArrowUpwardIcon fontSize="small" /></IconButton>
                        <IconButton size="small" aria-label={`Move ${s.name} later`} disabled={busy || i === page.stages.length - 1} onClick={() => move(i, 1)}><ArrowDownwardIcon fontSize="small" /></IconButton>
                        <Button size="small" disabled={busy} onClick={() => setEditing({ index: i, draft: draftOf(s) })}>Edit</Button>
                        <Button size="small" color="error" disabled={busy} onClick={() => void save(current.filter((_, j) => j !== i))}>Remove</Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      <ErrorText>{error}</ErrorText>
      {editing && (
        <StageDialog
          draft={editing.draft}
          isNew={editing.index === null}
          roles={roleChoices.map(r => r.role)}
          roleName={r => roleNames.get(r) ?? r}
          problem={d => {
            const next = editing.index === null ? [...current, d] : current.map((s, j) => (j === editing.index ? d : s));
            return workflowStagesProblem(next, roleChoices.map(r => r.role as string));
          }}
          busy={busy}
          onCancel={() => setEditing(null)}
          onSave={async d => {
            const next = editing.index === null ? [...current, d] : current.map((s, j) => (j === editing.index ? d : s));
            if (await save(next)) setEditing(null);
          }}
        />
      )}
    </Card>
  );
}

function StageDialog({ draft, isNew, roles, roleName, problem, busy, onCancel, onSave }: {
  draft: StageDraft;
  isNew: boolean;
  roles: MemberRole[];
  roleName: (role: MemberRole) => string;
  problem: (d: StageDraft) => string | null;
  busy: boolean;
  onCancel: () => void;
  onSave: (d: StageDraft) => Promise<void>;
}) {
  const [value, setValue] = useState(draft);
  const issue = value.name.trim() ? problem(value) : null;
  const rolePicker = (label: string, field: 'enter' | 'leave') => (
    <Autocomplete
      multiple
      options={roles}
      value={value[field]}
      getOptionLabel={roleName}
      onChange={(_, v) => setValue(d => ({ ...d, [field]: v }))}
      renderInput={params => <TextField {...params} label={label} helperText="Owners always may." />}
    />
  );
  return (
    <Dialog
      open
      title={isNew ? 'Add stage' : `Edit ${draft.name}`}
      onClose={onCancel}
      actions={(
        <>
          <Button variant="outlined" onClick={onCancel}>Cancel</Button>
          <Button variant="contained" disabled={busy || !value.name.trim() || !!issue} onClick={() => void onSave({ ...value, name: value.name.trim() })}>
            {isNew ? 'Add stage' : 'Save'}
          </Button>
        </>
      )}
    >
      <Stack spacing={2} sx={{ pt: 1 }}>
        <TextField label="Name" value={value.name} autoFocus onChange={e => setValue(d => ({ ...d, name: e.target.value }))} error={!!issue} helperText={issue ?? 'For example: Legal review'} />
        {rolePicker('Who may move entries into it', 'enter')}
        {rolePicker('Who may move entries out of it', 'leave')}
      </Stack>
    </Dialog>
  );
}
