import { useRef, useState } from 'react';
import { ASSET_TYPES, acceptedAssetTypes } from '@opencms/shared';
import type { Asset, AssetDetail, AssetFolderList } from '../../types/api';
import { api, errorMessage, formatBytes, uploadFile } from '../../utils/api';
import { useApi } from '../../utils/useApi';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Link from '@mui/material/Link';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Dialog, ErrorText, Loading, Muted } from '../ui';

// One asset: preview, title and alt text, its folder, where it's used, replace, download, delete.
export function AssetDetails({ projectId, assetId, canEdit, canDelete, onChanged, onClose }: {
  projectId: string;
  assetId: string | null;
  canEdit: boolean;
  canDelete: (a: Asset) => boolean;
  onChanged: () => void;
  onClose: () => void;
}) {
  const detail = useApi<AssetDetail>(assetId ? `/projects/${projectId}/assets/${assetId}` : null);
  const a = detail.data?.id === assetId ? detail.data : null;
  return (
    <Dialog open={assetId !== null} title={a?.title ?? 'File'} onClose={onClose} actions={<Button variant="outlined" onClick={onClose}>Close</Button>}>
      {!a && <Loading />}
      <ErrorText>{detail.error}</ErrorText>
      {a && <Details key={`${a.id}:${a.version}:${a.updatedAt}`} projectId={projectId} a={a} canEdit={canEdit} canDelete={canDelete(a)}
        onSaved={() => { detail.reload(); onChanged(); }} onDeleted={() => { onChanged(); onClose(); }} />}
    </Dialog>
  );
}

function Details({ projectId, a, canEdit, canDelete, onSaved, onDeleted }: {
  projectId: string;
  a: AssetDetail;
  canEdit: boolean;
  canDelete: boolean;
  onSaved: () => void;
  onDeleted: () => void;
}) {
  const [title, setTitle] = useState(a.title);
  const [alt, setAlt] = useState(a.alt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const replaceInput = useRef<HTMLInputElement>(null);
  const base = `/projects/${projectId}/assets/${a.id}`;
  const folders = useApi<AssetFolderList>(`/projects/${projectId}/asset-folders`);

  async function run(fn: () => Promise<unknown>, after: () => void) {
    setBusy(true);
    setError('');
    try {
      await fn();
      after();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const publicUrl = `${window.location.origin}${a.publicUrl}`;
  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'center', bgcolor: 'action.hover', borderRadius: 1, p: 1 }}>
        {a.kind === 'image'
          ? <Box component="img" src={`${a.fileUrl}?w=900&format=webp`} alt={a.alt || a.title} sx={{ display: 'block', maxWidth: '100%', maxHeight: 288, objectFit: 'contain' }} />
          : <Typography variant="h6" component="span" color="text.secondary" sx={{ py: 5, textTransform: 'uppercase' }}>{ASSET_TYPES[a.contentType]?.label ?? 'File'}</Typography>}
      </Box>
      <Muted>
        {a.filename} · {formatBytes(a.size)}{a.width ? ` · ${a.width}×${a.height}` : ''} · version {a.version}
      </Muted>

      <TextField label="Title" value={title} disabled={!canEdit} onChange={e => setTitle(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
      {a.kind === 'image' && (
        <TextField label="Alt text (describes the image for people who can't see it)" value={alt} disabled={!canEdit} onChange={e => setAlt(e.target.value)}
          slotProps={{ htmlInput: { maxLength: 500 } }} />
      )}
      {folders.data && (
        <TextField select label="Folder" value={a.folderId ?? ''} disabled={!canEdit || busy}
          onChange={e => void run(() => api(`/projects/${projectId}/assets/move`, 'POST', { assetIds: [a.id], folderId: e.target.value || null }), onSaved)}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
          <MenuItem value="">No folder</MenuItem>
          {folders.data.items.map(f => <MenuItem key={f.id} value={f.id}>{f.name}</MenuItem>)}
        </TextField>
      )}
      <ErrorText>{error}</ErrorText>

      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
        {canEdit && (
          <Button variant="contained" disabled={busy || !title.trim() || (title === a.title && alt === a.alt)}
            onClick={() => void run(() => api(base, 'PATCH', { title, alt }), onSaved)}>Save</Button>
        )}
        <Button variant="outlined" href={`${a.fileUrl}`} download={a.filename}>Download</Button>
        <Button variant="outlined" onClick={() => void navigator.clipboard?.writeText(publicUrl).then(() => setCopied(true))}>
          {copied ? 'Link copied' : 'Copy public link'}
        </Button>
        {canEdit && (
          <>
            <input ref={replaceInput} type="file" hidden aria-label="Replacement file" accept={acceptedAssetTypes(a.kind)}
              onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(() => uploadFile(`${base}/file`, f, 'PUT'), onSaved); }} />
            <Button variant="outlined" disabled={busy} onClick={() => replaceInput.current?.click()}>Replace file</Button>
          </>
        )}
        {canDelete && (
          <Button variant="outlined" color="error" disabled={busy}
            onClick={() => { if (confirm(`Delete "${a.title}"? Entries that use it will show it as missing.`)) void run(() => api(base, 'DELETE'), onDeleted); }}>
            Delete
          </Button>
        )}
      </Stack>
      <Muted>The public link works without signing in (websites use it). It changes when the file is replaced, and stops working when it's deleted.</Muted>

      <Box>
        <Typography variant="body2" sx={{ fontWeight: 500 }}>Used in</Typography>
        {a.usedBy.length === 0
          ? <Typography variant="body2" color="text.secondary">No entries.</Typography>
          : <Box component="ul" sx={{ typography: 'body2', pl: 2.5, my: 0 }}>{a.usedBy.map(e => <li key={e.id}><Link href={`/projects/${projectId}/entries/${e.id}`}>{e.title || 'Untitled'}</Link></li>)}</Box>}
        {a.publishedUses > 0 && <Typography variant="body2" color="warning.main" sx={{ mt: 0.5 }}>Published content uses it in {a.publishedUses} place{a.publishedUses === 1 ? '' : 's'}, so it can't be deleted.</Typography>}
      </Box>
    </Stack>
  );
}
