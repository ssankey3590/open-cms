import { useRef, useState, type MouseEvent } from 'react';
import {
  ASSET_TYPES,
  MAX_ASSET_COPYRIGHT_LENGTH,
  MAX_ASSET_CREDIT_LENGTH,
  acceptedAssetTypes,
  orderFoldersTree,
  type FocalPoint,
} from '@opencms/shared';
import type { Asset, AssetDetail, AssetFolderList } from '../../types/api';
import { api, errorMessage, formatBytes, uploadFile } from '../../utils/api';
import { useApi } from '../../utils/useApi';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Link from '@mui/material/Link';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Dialog, ErrorText, Loading, Muted } from '../ui';

// One asset: preview (with interactive focal point for images, video/audio players),
// title, alt text, tags, copyright, credit, folder, usage, replace, download, trash.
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

const sameFp = (a: FocalPoint | null, b: FocalPoint | null) =>
  (!a && !b) || (!!a && !!b && a.x === b.x && a.y === b.y);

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
  const [tagsText, setTagsText] = useState((a.tags ?? []).join(', '));
  const [copyright, setCopyright] = useState(a.copyright ?? '');
  const [credit, setCredit] = useState(a.credit ?? '');
  const [focalPoint, setFocalPoint] = useState<FocalPoint | null>(a.focalPoint ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const replaceInput = useRef<HTMLInputElement>(null);
  const base = `/projects/${projectId}/assets/${a.id}`;
  const folders = useApi<AssetFolderList>(`/projects/${projectId}/asset-folders`);
  const orderedFolders = folders.data ? orderFoldersTree(folders.data.items) : [];

  const parsedTags = tagsText.split(',').map(s => s.trim()).filter(Boolean);
  const dirty = title !== a.title
    || alt !== a.alt
    || copyright !== (a.copyright ?? '')
    || credit !== (a.credit ?? '')
    || parsedTags.join(',') !== (a.tags ?? []).join(',')
    || !sameFp(focalPoint, a.focalPoint ?? null);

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

  function handleImageClick(e: MouseEvent<HTMLImageElement>) {
    if (!canEdit) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.round(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * 1000) / 1000;
    const y = Math.round(Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)) * 1000) / 1000;
    setFocalPoint({ x, y });
  }

  const publicUrl = `${window.location.origin}${a.publicUrl}`;
  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'center', bgcolor: 'action.hover', borderRadius: 1, p: 1 }}>
        {a.kind === 'image' && (
          <Box sx={{ position: 'relative', display: 'inline-block', lineHeight: 0 }}>
            <Box
              component="img"
              src={`${a.fileUrl}?w=900&format=webp`}
              alt={a.alt || a.title}
              onClick={handleImageClick}
              sx={{ display: 'block', maxWidth: '100%', maxHeight: 288, objectFit: 'contain', cursor: canEdit ? 'crosshair' : 'default' }}
            />
            {focalPoint && (
              <Box
                aria-label="Focal point marker"
                sx={{
                  position: 'absolute',
                  left: `${focalPoint.x * 100}%`,
                  top: `${focalPoint.y * 100}%`,
                  width: 20,
                  height: 20,
                  transform: 'translate(-50%, -50%)',
                  borderRadius: '50%',
                  border: '2px solid',
                  borderColor: 'common.white',
                  bgcolor: 'primary.main',
                  opacity: 0.9,
                  boxShadow: 2,
                  pointerEvents: 'none',
                }}
              />
            )}
          </Box>
        )}
        {a.kind === 'video' && (
          <Box component="video" controls src={a.fileUrl} sx={{ maxWidth: '100%', maxHeight: 288, borderRadius: 1 }} />
        )}
        {a.kind === 'audio' && (
          <Box sx={{ py: 3, width: '100%', maxWidth: 400 }}>
            <Box component="audio" controls src={a.fileUrl} sx={{ width: '100%' }} />
          </Box>
        )}
        {a.kind === 'document' && (
          <Typography variant="h6" component="span" color="text.secondary" sx={{ py: 5, textTransform: 'uppercase' }}>
            {ASSET_TYPES[a.contentType]?.label ?? 'File'}
          </Typography>
        )}
      </Box>

      {a.kind === 'image' && (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <Muted>
            {focalPoint
              ? `Focal point: (${Math.round(focalPoint.x * 100)}%, ${Math.round(focalPoint.y * 100)}%) — used for fit=cover crops.`
              : canEdit ? 'Click anywhere on the image to set a focal point for fit=cover crops.' : 'No focal point set.'}
          </Muted>
          {canEdit && focalPoint && (
            <Button size="small" onClick={() => setFocalPoint(null)}>Clear focal point</Button>
          )}
        </Stack>
      )}

      <Muted>
        {a.filename} · {formatBytes(a.size)}{a.width ? ` · ${a.width}×${a.height}` : ''} · version {a.version}
      </Muted>

      <TextField label="Title" value={title} disabled={!canEdit} onChange={e => setTitle(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
      {a.kind === 'image' && (
        <TextField label="Alt text (describes the image for people who can't see it)" value={alt} disabled={!canEdit} onChange={e => setAlt(e.target.value)}
          slotProps={{ htmlInput: { maxLength: 500 } }} />
      )}
      <TextField
        label="Tags (comma-separated)"
        value={tagsText}
        disabled={!canEdit}
        onChange={e => setTagsText(e.target.value)}
        placeholder="hero, homepage, campaign"
      />
      {parsedTags.length > 0 && (
        <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
          {parsedTags.map((t, idx) => <Chip key={`${t}-${idx}`} label={t.toLowerCase()} size="small" variant="outlined" />)}
        </Stack>
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField label="Credit / attribution" value={credit} disabled={!canEdit} fullWidth onChange={e => setCredit(e.target.value)}
          slotProps={{ htmlInput: { maxLength: MAX_ASSET_CREDIT_LENGTH } }} />
        <TextField label="Copyright" value={copyright} disabled={!canEdit} fullWidth onChange={e => setCopyright(e.target.value)}
          slotProps={{ htmlInput: { maxLength: MAX_ASSET_COPYRIGHT_LENGTH } }} />
      </Stack>

      {folders.data && (
        <TextField select label="Folder" value={a.folderId ?? ''} disabled={!canEdit || busy}
          onChange={e => void run(() => api(`/projects/${projectId}/assets/move`, 'POST', { assetIds: [a.id], folderId: e.target.value || null }), onSaved)}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
          <MenuItem value="">No folder</MenuItem>
          {orderedFolders.map(f => (
            <MenuItem key={f.id} value={f.id}>{'\u00A0\u00A0'.repeat(f.depth)}{f.name}</MenuItem>
          ))}
        </TextField>
      )}
      <ErrorText>{error}</ErrorText>

      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
        {canEdit && (
          <Button variant="contained" disabled={busy || !title.trim() || !dirty}
            onClick={() => void run(() => api(base, 'PATCH', {
              title,
              alt,
              tags: parsedTags,
              copyright,
              credit,
              ...(a.kind === 'image' && { focalPoint }),
            }), onSaved)}>
            Save
          </Button>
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
            onClick={() => { if (confirm(`Move "${a.title}" to the Trash? You can restore it for 30 days.`)) void run(() => api(base, 'DELETE'), onDeleted); }}>
            Move to Trash
          </Button>
        )}
      </Stack>
      <Muted>The public link works without signing in (websites use it). It changes when the file is replaced, and stops working when it's moved to the Trash.</Muted>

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
