import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type SubmitEvent } from 'react';
import { OWNER_ONLY_PERMISSIONS, PERMISSION_GROUPS, type MemberRole, type Permission } from '@opencms/shared';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableFooter from '@mui/material/TableFooter';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import type { Theme } from '@mui/material/styles';
import { Card, ErrorText, Loading, Muted } from '../../components/ui';
import type { RoleInfo, RolesResponse, SchemaSummary } from '../../types/api';
import { ApiError, api, errorMessage } from '../../utils/api';
import { useApi } from '../../utils/useApi';

// Cells that differ from the default (or from "all content types").
const highlighted = { bgcolor: (theme: Theme) => theme.alpha((theme.vars ?? theme).palette.warning.main, 0.15) };
const roleHeader = { fontWeight: 500, textAlign: 'center', whiteSpace: 'nowrap' } as const;

interface Props {
  projectId: string;
  canEdit: boolean;           // roles.manage: Project Owners only
  onChanged: () => void;      // the caller's own permissions may have changed (stable)
}

type Role = RolesResponse['roles'][number];
// Builds a change from the roles as they are when its turn comes (null: nothing to do).
type Change = (current: RolesResponse) => Promise<RolesResponse> | null;

// Permission matrix. Each toggle saves immediately, sending the role's full permission
// set plus the version it was based on (a stale version is a 409).
//
// Changes queue up rather than turning the page off while one saves: each request goes
// after the one before and is built from the roles that one returned, so quick clicks
// don't conflict with each other. The matrices' cells are memoized, so a change re-renders
// the cells it changed, not all of them (a few hundred checkboxes).
export function RolesTab({ projectId, canEdit, onChanged }: Props) {
  const roles = useApi<RolesResponse>(`/projects/${projectId}/roles`);
  const contentTypes = useApi<SchemaSummary[]>(`/projects/${projectId}/content-types`);
  const { setData, reload } = roles;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(0);   // changes queued or saving

  // The newest roles: what the next queued change starts from. Set as soon as a response
  // arrives (the render follows later), and after every render (a reload).
  const latest = useRef<RolesResponse | null>(null);
  useLayoutEffect(() => { latest.current = roles.data; });
  const queue = useRef<Promise<void>>(Promise.resolve());

  const enqueue = useCallback((change: Change): Promise<void> => {
    setError('');
    setBusy(n => n + 1);
    const run = queue.current.then(async () => {
      const request = latest.current && change(latest.current);
      if (!request) return;
      try {
        const next = await request;
        latest.current = next;
        setData(next);
        onChanged();
      } catch (err) {
        setError(errorMessage(err));
        // Someone else changed roles meanwhile (or, deleting, members still hold the role).
        if (err instanceof ApiError && err.status === 409) reload();
      }
    }).finally(() => setBusy(n => n - 1));
    queue.current = run;
    return run;
  }, [setData, reload, onChanged]);

  const url = useCallback((role: MemberRole) => `/projects/${projectId}/roles/${encodeURIComponent(role)}`, [projectId]);
  // contentTypes: undefined keeps the role's restriction as it is.
  const save = useCallback((role: MemberRole, permissions: (r: Role) => Permission[], contentTypes?: (r: Role) => string[] | null) =>
    enqueue(current => {
      const r = current.roles.find(x => x.role === role);
      return r ? api<RolesResponse>(url(role), 'PUT', { permissions: permissions(r), contentTypes: contentTypes?.(r), permissionsVersion: current.permissionsVersion }) : null;
    }), [enqueue, url]);

  const togglePermission = useCallback((role: MemberRole, perm: Permission) =>
    void save(role, r => (r.effective.includes(perm) ? r.effective.filter(p => p !== perm) : [...r.effective, perm])), [save]);
  const reset = useCallback((role: MemberRole) => void save(role, r => r.defaults ?? r.effective), [save]);

  const uids = useMemo(() => contentTypes.data?.map(ct => ct.uid) ?? [], [contentTypes.data]);
  // uid null: "All content types". Unticking a type of an unrestricted role restricts it to
  // all the others; ticking "All content types" lifts the restriction.
  const toggleScope = useCallback((role: MemberRole, uid: string | null) => void save(role, r => r.effective, r => {
    if (uid === null) return r.contentTypes ? null : uids;
    const current = r.contentTypes?.filter(u => uids.includes(u)) ?? uids;
    return current.includes(uid) ? current.filter(u => u !== uid) : uids.filter(u => u === uid || current.includes(u));
  }), [save, uids]);

  if (roles.loading && !roles.data) return <Loading />;
  if (!roles.data) return <ErrorText>{roles.error}</ErrorText>;
  const data = roles.data;

  return (
    <Stack spacing={3}>
      <Card title="Role permissions">
        <Box sx={{ mb: 2 }}>
          <Muted>
            {canEdit
              ? 'Changes save immediately and apply to everyone with that role. Highlighted cells differ from the default; custom roles have no defaults.'
              : 'Only Project Owners can change these. Highlighted cells differ from the default.'}
          </Muted>
          <ErrorText>{error}</ErrorText>
        </Box>
        <PermissionMatrix roles={data.roles} canEdit={canEdit} onToggle={togglePermission} onReset={reset} />
      </Card>
      <CustomRoles
        data={data} canEdit={canEdit} saving={busy > 0}
        onCreate={(name, from) => enqueue(c => api<RolesResponse>(`/projects/${projectId}/roles`, 'POST', { name, from, permissionsVersion: c.permissionsVersion }))}
        onRename={(role, name) => enqueue(c => api<RolesResponse>(url(role), 'PATCH', { name, permissionsVersion: c.permissionsVersion }))}
        onDelete={role => enqueue(c => api<RolesResponse>(`${url(role)}?permissionsVersion=${c.permissionsVersion}`, 'DELETE'))}
      />
      {contentTypes.data && contentTypes.data.length > 0 && (
        <ContentTypeScopes roles={data.roles} contentTypes={contentTypes.data} canEdit={canEdit} onToggle={toggleScope} />
      )}
    </Stack>
  );
}

const PermissionMatrix = memo(function PermissionMatrix({ roles, canEdit, onToggle, onReset }: {
  roles: Role[];
  canEdit: boolean;
  onToggle: (role: MemberRole, perm: Permission) => void;
  onReset: (role: MemberRole) => void;
}) {
  return (
    <TableContainer>
      <Table>
        <TableHead>
          <TableRow>
            <TableCell sx={{ color: 'text.secondary', fontWeight: 500 }}>Permission</TableCell>
            {roles.map(r => (
              <TableCell key={r.role} sx={roleHeader}>{r.name}</TableCell>
            ))}
          </TableRow>
        </TableHead>
        {PERMISSION_GROUPS.map(group => (
          <TableBody key={group.label}>
            <TableRow>
              <TableCell colSpan={roles.length + 1} sx={{ pt: 2, pb: 0.5, typography: 'overline', lineHeight: 1.5, color: 'text.secondary' }}>
                {group.label}
              </TableCell>
            </TableRow>
            {group.permissions.map(perm => (
              <TableRow key={perm.key}>
                <TableCell>{perm.label}</TableCell>
                {roles.map(r => {
                  const on = r.effective.includes(perm.key);
                  return (
                    <PermissionCell
                      key={r.role}
                      role={r.role}
                      label={`${r.name}: ${perm.label}`}
                      perm={perm.key}
                      checked={on}
                      // null: no defaults to differ from (a custom role); else the default.
                      defaultOn={r.defaults ? r.defaults.includes(perm.key) : null}
                      disabled={!canEdit || !r.customizable || OWNER_ONLY_PERMISSIONS.includes(perm.key)}
                      onToggle={onToggle}
                    />
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        ))}
        {canEdit && (
          <TableFooter>
            <TableRow>
              <TableCell />
              {roles.map(r => {
                const defaults = r.defaults;
                const customized = r.customizable && !!defaults &&
                  (r.effective.length !== defaults.length || r.effective.some(p => !defaults.includes(p)));
                return (
                  <TableCell key={r.role} align="center">
                    {customized && <Button variant="outlined" size="small" onClick={() => onReset(r.role)}>Reset</Button>}
                  </TableCell>
                );
              })}
            </TableRow>
          </TableFooter>
        )}
      </Table>
    </TableContainer>
  );
});

const PermissionCell = memo(function PermissionCell({ role, label, perm, checked, defaultOn, disabled, onToggle }: {
  role: MemberRole;
  label: string;
  perm: Permission;
  checked: boolean;
  defaultOn: boolean | null;
  disabled: boolean;
  onToggle: (role: MemberRole, perm: Permission) => void;
}) {
  const isDefault = defaultOn === null || checked === defaultOn;
  return (
    <TableCell align="center" padding="none" sx={isDefault ? undefined : highlighted} title={isDefault ? undefined : `Default: ${defaultOn ? 'on' : 'off'}`}>
      <Checkbox size="small" checked={checked} disabled={disabled} onChange={() => onToggle(role, perm)} slotProps={{ input: { 'aria-label': label } }} />
    </TableCell>
  );
});

// Which content types each role's entry permissions apply to. Entries of the other
// types are read only for that role.
const ContentTypeScopes = memo(function ContentTypeScopes({ roles, contentTypes, canEdit, onToggle }: {
  roles: Role[];
  contentTypes: SchemaSummary[];
  canEdit: boolean;
  onToggle: (role: MemberRole, uid: string | null) => void;   // null: all content types
}) {
  return (
    <Card title="Content type restrictions">
      <Box sx={{ mb: 2 }}>
        <Muted>
          Limit a role's entry permissions (creating, editing, deleting, review and publishing) to some content types.
          Entries of the other content types stay readable and exportable. A role with no content type ticked can
          only read and export entries. New content types aren't added to a restricted role automatically.
        </Muted>
      </Box>
      <TableContainer>
        <Table>
          <TableHead>
            <TableRow>
              <TableCell sx={{ color: 'text.secondary', fontWeight: 500 }}>Entries of</TableCell>
              {roles.map(r => (
                <TableCell key={r.role} sx={roleHeader}>{r.name}</TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            <TableRow>
              <TableCell sx={{ fontWeight: 500 }}>All content types</TableCell>
              {roles.map(r => (
                <ScopeCell key={r.role} role={r.role} uid={null} label={`${r.name}: all content types`} checked={!r.contentTypes}
                  highlight={!!r.contentTypes} disabled={!canEdit || !r.customizable} onToggle={onToggle} />
              ))}
            </TableRow>
            {contentTypes.map(ct => (
              <TableRow key={ct.uid}>
                <TableCell>{ct.title}</TableCell>
                {roles.map(r => {
                  const on = !r.contentTypes || r.contentTypes.includes(ct.uid);
                  return (
                    <ScopeCell key={r.role} role={r.role} uid={ct.uid} label={`${r.name}: ${ct.title}`} checked={on} highlight={false}
                      disabled={!canEdit || !r.customizable} onToggle={onToggle} />
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Card>
  );
});

const ScopeCell = memo(function ScopeCell({ role, uid, label, checked, highlight, disabled, onToggle }: {
  role: MemberRole;
  uid: string | null;
  label: string;
  checked: boolean;
  highlight: boolean;
  disabled: boolean;
  onToggle: (role: MemberRole, uid: string | null) => void;
}) {
  return (
    <TableCell align="center" padding="none" sx={highlight ? highlighted : undefined}>
      <Checkbox size="small" checked={checked} disabled={disabled} onChange={() => onToggle(role, uid)} slotProps={{ input: { 'aria-label': label } }} />
    </TableCell>
  );
});

// Named roles the owners add next to the default ones. A new role starts as a copy of
// another role's permissions (and content types), then changes like any other column.
function CustomRoles({ data, canEdit, saving, onCreate, onRename, onDelete }: {
  data: RolesResponse;
  canEdit: boolean;
  saving: boolean;
  onCreate: (name: string, from: MemberRole) => Promise<void>;
  onRename: (role: MemberRole, name: string) => Promise<void>;
  onDelete: (role: MemberRole) => Promise<void>;
}) {
  const custom = data.roles.filter(r => r.custom);
  const [name, setName] = useState('');
  const [from, setFrom] = useState<MemberRole>('contributor');
  const full = custom.length >= data.maxCustomRoles;

  const create = async (e: SubmitEvent) => {
    e.preventDefault();
    await onCreate(name.trim(), from);
    setName('');
  };

  return (
    <Card title="Custom roles">
      <Muted>
        Add roles of your own, such as “Legal Reviewer”, next to the default ones. Set their permissions in the table above.
      </Muted>
      {custom.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>No custom roles yet.</Typography>}
      <List disablePadding sx={{ mt: 1 }}>
        {custom.map(r => <CustomRoleRow key={r.role} role={r} canEdit={canEdit} saving={saving} onRename={n => onRename(r.role, n)} onDelete={() => onDelete(r.role)} />)}
      </List>
      {canEdit && (
        <Stack component="form" onSubmit={e => void create(e)} direction="row" spacing={2} useFlexGap
          sx={{ flexWrap: 'wrap', alignItems: 'center', mt: 2, pt: 2, borderTop: 1, borderColor: 'divider' }}>
          <TextField label="New role" value={name} onChange={e => setName(e.target.value)} placeholder="Name" required slotProps={{ htmlInput: { maxLength: 60 } }} />
          <TextField select label="Start from" value={from} onChange={e => setFrom(e.target.value as MemberRole)} sx={{ minWidth: 160 }}>
            {data.roles.map(r => <MenuItem key={r.role} value={r.role}>{r.name}</MenuItem>)}
          </TextField>
          <Button type="submit" variant="contained" disabled={!name.trim() || saving || full}>Create role</Button>
          {full && <Typography variant="body2" color="text.secondary">A project can have at most {data.maxCustomRoles} custom roles.</Typography>}
        </Stack>
      )}
    </Card>
  );
}

function CustomRoleRow({ role, canEdit, saving, onRename, onDelete }: {
  role: RoleInfo;
  canEdit: boolean;
  saving: boolean;
  onRename: (name: string) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [name, setName] = useState(role.name);
  const held = role.members > 0;
  return (
    <ListItem divider disableGutters sx={{ flexWrap: 'wrap', justifyContent: 'space-between', gap: 1.5 }}>
      {canEdit ? (
        <Stack component="form" onSubmit={e => { e.preventDefault(); void onRename(name.trim()); }} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <TextField value={name} onChange={e => setName(e.target.value)} required slotProps={{ htmlInput: { 'aria-label': `Name of ${role.name}`, maxLength: 60 } }} />
          <Button type="submit" variant="outlined" disabled={saving || !name.trim() || name.trim() === role.name}>Rename</Button>
        </Stack>
      ) : (
        <Typography component="span" sx={{ fontWeight: 500 }}>{role.name}</Typography>
      )}
      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
        <Typography variant="body2" color="text.secondary">{role.members} member{role.members === 1 ? '' : 's'}</Typography>
        {canEdit && (
          // The title is on a wrapper: a disabled button doesn't get the pointer.
          <span title={held ? 'Give its members another role first' : undefined}>
            <Button
              variant="outlined"
              color="error"
              disabled={saving || held}
              aria-label={`Delete ${role.name}`}
              onClick={() => confirm(`Delete the role "${role.name}"?`) && void onDelete()}
            >
              Delete
            </Button>
          </span>
        )}
      </Stack>
    </ListItem>
  );
}
