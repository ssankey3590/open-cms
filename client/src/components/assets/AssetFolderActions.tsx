import { useState } from 'react';
import { ASSET_FOLDER_LIMITS, folderNameProblem } from '@opencms/shared';
import type { AssetFolder } from '../../types/api';
import { api, errorMessage } from '../../utils/api';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import { Dialog, ErrorText } from '../ui';

// The Assets tab's folder buttons: New folder, and for the folder shown, Rename and Delete.
// The server decides finally (names unique whatever their case; only empty folders go).
export function AssetFolderActions({ projectId, folder, onChanged }: {
  projectId: string;
  folder: AssetFolder | null;                  // the folder shown, if one is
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
          <Button variant="outlined" onClick={() => { setError(''); setNaming('rename'); }}>Rename folder</Button>
          <Button variant="outlined" color="error" onClick={() => void remove()}>Delete folder</Button>
        </>
      )}
      <ErrorText>{error}</ErrorText>
      {naming && (
        <FolderNameDialog
          title={naming === 'new' ? 'New folder' : 'Rename folder'}
          initial={naming === 'rename' ? folder?.name ?? '' : ''}
          onClose={() => setNaming(null)}
          onSave={async name => {
            const saved = naming === 'new'
              ? await api<AssetFolder>(base, 'POST', { name })
              : await api<AssetFolder>(`${base}/${folder!.id}`, 'PATCH', { name });
            setNaming(null);
            onChanged(saved.id);
          }}
        />
      )}
    </>
  );
}

function FolderNameDialog({ title, initial, onClose, onSave }: {
  title: string;
  initial: string;
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const problem = name.trim() ? folderNameProblem(name) : null;

  async function save() {
    setBusy(true);
    setError('');
    try {
      await onSave(name.trim());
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
      <TextField label="Folder name" value={name} autoFocus fullWidth onChange={e => setName(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && name.trim() && !problem) void save(); }}
        error={!!problem} helperText={problem ?? ' '} slotProps={{ htmlInput: { maxLength: ASSET_FOLDER_LIMITS.maxName + 20 } }} />
      <ErrorText>{error}</ErrorText>
    </Dialog>
  );
}
