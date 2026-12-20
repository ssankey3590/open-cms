import { useState } from 'react';
import {
  ASSET_FOLDER_LIMITS,
  folderDescendants,
  folderNameProblem,
  orderFoldersTree,
} from '@opencms/shared';
import type { AssetFolder } from '../../types/api';
import { api, errorMessage } from '../../utils/api';
import Button from '@mui/material/Button';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import { Dialog, ErrorText } from '../ui';

// The Assets tab's folder buttons: New folder, and for the folder shown, Rename / Move and Delete.
// The server decides finally (names unique per parent; max depth 5; only empty folders go).
export function AssetFolderActions({ projectId, folder, folders = [], onChanged }: {
  projectId: string;
  folder: AssetFolder | null;                  // the folder shown, if one is
  folders?: AssetFolder[];                     // all project folders, for the parent picker
  onChanged: (show?: string) => void;          // reload; show: the folder to show next ('' = all files)
}) {
  const [naming, setNaming] = useState<'new' | 'rename' | null>(null);
  const [error, setError] = useState('');
  const base = `/projects/${projectId}/asset-folders`;

  async function remove() {
    if (!folder || !confirm(`Delete the folder "${folder.name}"?`)) return;
    setError('');
    try {
      await api(`${base}/${folder.id}`, 'DELETE');
      onChanged('');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <>
      <Button variant="outlined" onClick={() => { setError(''); setNaming('new'); }}>New folder</Button>
      {folder && (
        <>
          <Button variant="outlined" onClick={() => { setError(''); setNaming('rename'); }}>Edit folder</Button>
          <Button variant="outlined" color="error" onClick={() => void remove()}>Delete folder</Button>
        </>
      )}
      <ErrorText>{error}</ErrorText>
      {naming && (
        <FolderDialog
          title={naming === 'new' ? 'New folder' : 'Edit folder'}
          initialName={naming === 'rename' ? folder?.name ?? '' : ''}
          initialParentId={naming === 'rename' ? (folder?.parentId ?? '') : (folder?.id ?? '')}
          editingId={naming === 'rename' ? folder?.id : undefined}
          folders={folders}
          onClose={() => setNaming(null)}
          onSave={async (name, parentId) => {
            const saved = naming === 'new'
              ? await api<AssetFolder>(base, 'POST', { name, parentId })
              : await api<AssetFolder>(`${base}/${folder!.id}`, 'PATCH', { name, parentId });
            setNaming(null);
            onChanged(saved.id);
          }}
        />
      )}
    </>
  );
}

function FolderDialog({ title, initialName, initialParentId, editingId, folders, onClose, onSave }: {
  title: string;
  initialName: string;
  initialParentId: string;
  editingId?: string;
  folders: AssetFolder[];
  onClose: () => void;
  onSave: (name: string, parentId: string | null) => Promise<void>;
}) {
  const [name, setName] = useState(initialName);
  const [parentId, setParentId] = useState(initialParentId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const problem = name.trim() ? folderNameProblem(name) : null;

  const excluded = editingId ? new Set([editingId, ...folderDescendants(editingId, folders)]) : new Set<string>();
  const parentOptions = orderFoldersTree(folders).filter(f => !excluded.has(f.id));

  async function save() {
    setBusy(true);
    setError('');
    try {
      await onSave(name.trim(), parentId || null);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Dialog open title={title} onClose={onClose} maxWidth="xs" actions={
      <>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !name.trim() || !!problem} onClick={() => void save()}>Save</Button>
      </>
    }>
      <Stack spacing={2}>
        <TextField label="Folder name" value={name} autoFocus fullWidth onChange={e => setName(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && name.trim() && !problem) void save(); }}
          error={!!problem} helperText={problem ?? ' '} slotProps={{ htmlInput: { maxLength: ASSET_FOLDER_LIMITS.maxName + 20 } }} />
        <TextField select label="Parent folder" value={parentId} fullWidth onChange={e => setParentId(e.target.value)}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
          <MenuItem value="">None (top-level)</MenuItem>
          {parentOptions.map(f => (
            <MenuItem key={f.id} value={f.id}>{'\u00A0\u00A0'.repeat(f.depth)}{f.name}</MenuItem>
          ))}
        </TextField>
        <ErrorText>{error}</ErrorText>
      </Stack>
    </Dialog>
  );
}
