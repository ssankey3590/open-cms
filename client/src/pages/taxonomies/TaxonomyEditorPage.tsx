import { useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';
import {
  TAXONOMY_LIMITS,
  flattenTaxonomyTerms,
  termSubtreeUids,
  toUid,
  validateTaxonomyTerms,
  type TaxonomyTerm,
} from '@opencms/shared';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { AppShell } from '../../components/AppShell';
import { Card, ErrorText, Loading, Muted } from '../../components/ui';
import type { ProjectAccess, Taxonomy } from '../../types/api';
import { api, errorMessage } from '../../utils/api';
import { useApi } from '../../utils/useApi';
import { useLeaveGuard } from '../../utils/useLeaveGuard';

export function TaxonomyEditorPage() {
  const { projectId, uid } = useParams<{ projectId: string; uid: string }>();
  const back = { label: 'Content model', to: `/projects/${projectId}?tab=model` };
  const taxonomy = useApi<Taxonomy>(`/projects/${projectId}/taxonomies/${uid}`, { onlyThisPath: true });
  const access = useApi<ProjectAccess>(`/projects/${projectId}/me`);

  if ((taxonomy.loading && !taxonomy.data) || (access.loading && !access.data)) {
    return <AppShell breadcrumbs={[back]}><Loading /></AppShell>;
  }
  if (!taxonomy.data || !access.data) {
    return <AppShell breadcrumbs={[back]}><ErrorText>{taxonomy.error || access.error || 'Taxonomy not found'}</ErrorText></AppShell>;
  }

  return (
    <AppShell breadcrumbs={[back]}>
      <Editor
        key={`${taxonomy.data.uid}:${taxonomy.data.version}`}
        projectId={projectId!}
        saved={taxonomy.data}
        canEdit={access.data.permissions.includes('taxonomies.manage')}
        onSaved={t => taxonomy.setData(t)}
      />
    </AppShell>
  );
}

function Editor({ projectId, saved, canEdit, onSaved }: {
  projectId: string;
  saved: Taxonomy;
  canEdit: boolean;
  onSaved: (next: Taxonomy) => void;
}) {
  const navigate = useNavigate();
  const [name, setName] = useState(saved.name);
  const [description, setDescription] = useState(saved.description);
  const [terms, setTerms] = useState<TaxonomyTerm[]>(saved.terms);
  const [newName, setNewName] = useState('');
  const [newParent, setNewParent] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const dirty = name !== saved.name || description !== saved.description || JSON.stringify(terms) !== JSON.stringify(saved.terms);
  const allowLeaving = useLeaveGuard(dirty);

  const validation = useMemo(() => validateTaxonomyTerms(terms), [terms]);
  const flat = useMemo(() => flattenTaxonomyTerms(terms), [terms]);

  const savedUids = useMemo(() => new Set(saved.terms.map(t => t.uid)), [saved.terms]);

  function addTerm() {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const base = toUid(trimmed);
    const taken = new Set(terms.map(t => t.uid));
    let uid = base;
    for (let i = 2; taken.has(uid); i++) uid = `${base.slice(0, 60)}_${i}`;
    setTerms([...terms, { uid, name: trimmed, ...(newParent && { parentUid: newParent }) }]);
    setNewName('');
    setNewParent('');
  }

  function updateTerm(uid: string, patch: Partial<TaxonomyTerm>) {
    setTerms(prev => prev.map(t => {
      if (t.uid !== uid) return t;
      const next = { ...t, ...patch };
      if (!next.parentUid) delete next.parentUid;
      return next;
    }));
  }

  function removeTerm(uid: string) {
    // Reparent direct children to the removed term's parent so they aren't orphaned.
    const removed = terms.find(t => t.uid === uid);
    setTerms(prev => prev
      .filter(t => t.uid !== uid)
      .map(t => (t.parentUid === uid ? { ...t, ...(removed?.parentUid ? { parentUid: removed.parentUid } : { parentUid: undefined }) } : t))
      .map(t => {
        if (!t.parentUid) {
          const copy = { ...t };
          delete copy.parentUid;
          return copy;
        }
        return t;
      }));
  }

  async function save() {
    setSaving(true);
    setError('');
    try {
      const updated = await api<Taxonomy>(`/projects/${projectId}/taxonomies/${saved.uid}`, 'PUT', {
        name: name.trim(),
        description: description.trim(),
        terms,
        version: saved.version,
      });
      onSaved(updated);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!confirm(`Delete taxonomy "${saved.name}"? This can't be undone.`)) return;
    setError('');
    try {
      await api(`/projects/${projectId}/taxonomies/${saved.uid}`, 'DELETE');
      allowLeaving();
      navigate(`/projects/${projectId}?tab=model`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const used = saved.usedBy;
  const totalUses = (used?.contentTypes.length ?? 0) + (used?.globalFields.length ?? 0) + (used?.reusableBlocks.length ?? 0);

  return (
    <Stack spacing={3}>
      <Stack direction="row" spacing={2} useFlexGap sx={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Typography variant="h4" component="h1">{saved.name}</Typography>
          <Typography component="code" variant="caption" color="text.secondary" sx={{ px: 0.75, py: 0.25, borderRadius: 1, bgcolor: 'action.hover', fontFamily: 'monospace' }}>{saved.uid}</Typography>
          <Chip size="small" label={`v${saved.version}`} />
        </Stack>
        {canEdit && (
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" color="error" onClick={() => void remove()}>Delete</Button>
            <Button variant="contained" disabled={saving || !dirty || !name.trim() || validation.issues.length > 0} onClick={() => void save()}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </Stack>
        )}
      </Stack>

      <ErrorText>{error}</ErrorText>

      <Card title="Details">
        <Stack spacing={2}>
          <TextField label="Name" value={name} disabled={!canEdit} onChange={e => setName(e.target.value)} required />
          <TextField label="Description" value={description} disabled={!canEdit} onChange={e => setDescription(e.target.value)} multiline minRows={2} />
        </Stack>
      </Card>

      <Card title={`Terms (${terms.length})`}>
        {terms.length === 0 && (
          <Muted>No terms yet. Add categories, tags or topics below — terms can be nested up to {TAXONOMY_LIMITS.maxDepth} levels deep.</Muted>
        )}
        <List disablePadding>
          {flat.map(({ term, depth }) => {
            const subtree = new Set(termSubtreeUids(terms, term.uid));
            const parentChoices = flat.filter(x => !subtree.has(x.term.uid));
            const index = terms.findIndex(t => t.uid === term.uid);
            const termIssue = validation.issues.find(i => i.path[0] === index)?.message;
            return (
              <ListItem key={term.uid} divider disableGutters sx={{ display: 'block', py: 1.25 }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'center' }, pl: depth * 2.5 }}>
                  <TextField
                    size="small"
                    label="Term name"
                    value={term.name}
                    disabled={!canEdit}
                    onChange={e => updateTerm(term.uid, { name: e.target.value })}
                    sx={{ flex: 1 }}
                  />
                  <TextField
                    size="small"
                    label="UID"
                    value={term.uid}
                    disabled={!canEdit || savedUids.has(term.uid)}
                    onChange={e => updateTerm(term.uid, { uid: e.target.value })}
                    sx={{ width: { sm: 180 } }}
                    slotProps={{ htmlInput: { style: { fontFamily: 'monospace' } } }}
                  />
                  <TextField
                    select
                    size="small"
                    label="Parent"
                    value={term.parentUid ?? ''}
                    disabled={!canEdit}
                    onChange={e => updateTerm(term.uid, { parentUid: e.target.value || undefined })}
                    sx={{ width: { sm: 200 } }}
                    slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
                  >
                    <MenuItem value="">None (top level)</MenuItem>
                    {parentChoices.map(c => (
                      <MenuItem key={c.term.uid} value={c.term.uid} sx={{ pl: 2 + c.depth * 2 }}>
                        {c.term.name}
                      </MenuItem>
                    ))}
                  </TextField>
                  {canEdit && (
                    <IconButton size="small" color="error" aria-label={`Remove ${term.name}`} onClick={() => removeTerm(term.uid)}>
                      <CloseIcon fontSize="small" />
                    </IconButton>
                  )}
                </Stack>
                {termIssue && <Box sx={{ pl: depth * 2.5, mt: 0.5 }}><ErrorText>{termIssue}</ErrorText></Box>}
              </ListItem>
            );
          })}
        </List>

        {canEdit && terms.length < TAXONOMY_LIMITS.maxTerms && (
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.5}
            sx={{ mt: 2, pt: 2, borderTop: 1, borderColor: 'divider', alignItems: { sm: 'center' } }}
          >
            <TextField
              size="small"
              label="New term"
              placeholder="Term name"
              value={newName}
              onChange={e => setNewName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTerm(); } }}
              sx={{ flex: 1 }}
            />
            <TextField
              select
              size="small"
              label="Parent term"
              value={newParent}
              onChange={e => setNewParent(e.target.value)}
              sx={{ width: { sm: 220 } }}
              slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
            >
              <MenuItem value="">None (top level)</MenuItem>
              {flat.map(c => (
                <MenuItem key={c.term.uid} value={c.term.uid} sx={{ pl: 2 + c.depth * 2 }}>
                  {c.term.name}
                </MenuItem>
              ))}
            </TextField>
            <Button variant="outlined" startIcon={<AddIcon />} disabled={!newName.trim()} onClick={addTerm}>
              Add term
            </Button>
          </Stack>
        )}
      </Card>

      {used && (
        <Card title="Used by">
          {totalUses === 0 ? (
            <Muted>No content types, global fields or reusable blocks use this taxonomy yet.</Muted>
          ) : (
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
              {used.contentTypes.map(ct => (
                <Chip key={`ct:${ct.uid}`} component={RouterLink} to={`/projects/${projectId}/content-types/${ct.uid}`} clickable label={ct.title} />
              ))}
              {used.globalFields.map(gf => (
                <Chip key={`gf:${gf.uid}`} component={RouterLink} to={`/projects/${projectId}/global-fields/${gf.uid}`} clickable variant="outlined" label={`Global: ${gf.title}`} />
              ))}
              {used.reusableBlocks.map(b => (
                <Chip key={`rb:${b.uid}`} component={RouterLink} to={`/projects/${projectId}/reusable-blocks/${b.uid}`} clickable variant="outlined" label={`Block: ${b.title}`} />
              ))}
            </Stack>
          )}
        </Card>
      )}
    </Stack>
  );
}
