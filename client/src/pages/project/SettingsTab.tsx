import { useState, type SubmitEvent } from 'react';
import type { Locale } from '@opencms/shared';
import CloseIcon from '@mui/icons-material/Close';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Card, ErrorText, Muted } from '../../components/ui';
import type { Project } from '../../types/api';
import { api, errorMessage } from '../../utils/api';
import { DeleteProjectDialog } from './DeleteProjectDialog';

export function SettingsTab({ project, canDelete, onSaved }: { project: Project; canDelete: boolean; onSaved: () => void }) {
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    setError('');
    setSaved(false);
    try {
      await api(`/projects/${project.id}`, 'PATCH', { name, description });
      setSaved(true);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Stack spacing={3}>
      <Card title="Project settings">
        <Stack component="form" onSubmit={handleSubmit} spacing={2} sx={{ maxWidth: 576 }}>
          <TextField label="Name" value={name} onChange={e => setName(e.target.value)} required />
          <TextField label="Description" value={description} onChange={e => setDescription(e.target.value)} />
          <Muted>Slug: <Box component="code" sx={{ fontFamily: 'monospace' }}>{project.slug}</Box> (can't be changed; delivery API URLs will use it)</Muted>
          <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
            <Button type="submit" variant="contained">Save</Button>
            {saved && <Typography variant="body2" color="success.main">Saved</Typography>}
          </Stack>
          <ErrorText>{error}</ErrorText>
        </Stack>
      </Card>
      <LocalesCard project={project} onSaved={onSaved} />
      {canDelete && <DeleteProjectCard project={project} />}
    </Stack>
  );
}

// Owners only (project.delete is owner-only).
function DeleteProjectCard({ project }: { project: Project }) {
  const [deleting, setDeleting] = useState(false);
  return (
    <Card title="Delete project">
      <Muted>
        Deletes the project and everything in it: its entries, content types, templates, assets and files, environments,
        delivery tokens and webhooks. Websites using its content stop getting it. It can't be undone.
      </Muted>
      <Button color="error" variant="outlined" onClick={() => setDeleting(true)} sx={{ mt: 2 }}>Delete project</Button>
      {deleting && <DeleteProjectDialog project={project} onClose={() => setDeleting(false)} />}
    </Card>
  );
}

// The languages entries can be translated into. The default locale holds entries' main
// values, so it stays; removing another locale deletes its translations.
function LocalesCard({ project, onSaved }: { project: Project; onSaved: () => void }) {
  const [locales, setLocales] = useState<Locale[]>(project.locales);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const dirty = JSON.stringify(locales) !== JSON.stringify(project.locales);
  const update = (i: number, patch: Partial<Locale>) => { setSaved(false); setLocales(ls => ls.map((l, j) => (j === i ? { ...l, ...patch } : l))); };

  async function save() {
    setError('');
    const removed = project.locales.filter(l => !locales.some(n => n.code === l.code));
    if (removed.length && !confirm(`Remove ${removed.map(l => l.name).join(', ')}? Their translations are deleted, including in published content.`)) return;
    try {
      await api(`/projects/${project.id}/locales`, 'PUT', { locales });
      setSaved(true);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Card title="Languages">
      <Muted>Entries are written in the default language and can be translated into the others. A translation falls back to another language for anything not translated yet.</Muted>
      <Stack component="ul" spacing={1} sx={{ mt: 2, mb: 0, p: 0, listStyle: 'none' }}>
        {locales.map((l, i) => (
          <Stack component="li" key={l.code} direction="row" spacing={2} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
            <Typography component="code" variant="body2" color="text.secondary" sx={{ width: 64, fontFamily: 'monospace' }}>{l.code}</Typography>
            <TextField value={l.name} onChange={e => update(i, { name: e.target.value })} slotProps={{ htmlInput: { 'aria-label': `Name of ${l.code}` } }} />
            {l.code === project.defaultLocale ? <Chip size="small" color="primary" variant="outlined" label="Default" /> : (
              <>
                <TextField select value={l.fallback ?? ''} onChange={e => update(i, { fallback: e.target.value || undefined })} sx={{ minWidth: 200 }}
                  slotProps={{ select: { displayEmpty: true }, htmlInput: { 'aria-label': `Fallback for ${l.code}` } }}>
                  <MenuItem value="">Falls back to {project.locales.find(x => x.code === project.defaultLocale)?.name ?? project.defaultLocale}</MenuItem>
                  {locales.filter(o => o.code !== l.code && o.code !== project.defaultLocale).map(o => <MenuItem key={o.code} value={o.code}>Falls back to {o.name}</MenuItem>)}
                </TextField>
                <IconButton color="error" aria-label={`Remove ${l.name}`} title={`Remove ${l.name}`} onClick={() => { setSaved(false); setLocales(ls => ls.filter((_, j) => j !== i)); }}>
                  <CloseIcon fontSize="small" />
                </IconButton>
              </>
            )}
          </Stack>
        ))}
      </Stack>
      <Stack component="form" direction="row" spacing={2} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center', mt: 2, pt: 2, borderTop: 1, borderColor: 'divider' }}
        onSubmit={e => { e.preventDefault(); setSaved(false); setLocales(ls => [...ls, { code: code.trim().toLowerCase(), name: name.trim() }]); setCode(''); setName(''); }}>
        <TextField label="Language code" value={code} onChange={e => setCode(e.target.value)} placeholder="fr-fr" required />
        <TextField label="Language name" value={name} onChange={e => setName(e.target.value)} placeholder="French" required />
        <Button type="submit" variant="outlined">Add language</Button>
      </Stack>
      <Stack direction="row" spacing={2} sx={{ alignItems: 'center', mt: 2 }}>
        <Button variant="contained" disabled={!dirty} onClick={() => void save()}>Save languages</Button>
        {saved && <Typography variant="body2" color="success.main">Saved</Typography>}
        <ErrorText>{error}</ErrorText>
      </Stack>
    </Card>
  );
}
