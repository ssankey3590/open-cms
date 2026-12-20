import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import { ASSET_TYPES, acceptedAssetTypes, orderFoldersTree, type AssetKind } from '@opencms/shared';
import type { Asset, AssetFolder, AssetFolderList, AssetList } from '../../types/api';
import { errorMessage, formatBytes, uploadFile } from '../../utils/api';
import { pageOffset, pageRange } from '../../utils/paging';
import { useApi } from '../../utils/useApi';
import { useDebounced } from '../../utils/useDebounced';
import AudioFileOutlinedIcon from '@mui/icons-material/AudioFileOutlined';
import CloudUploadOutlinedIcon from '@mui/icons-material/CloudUploadOutlined';
import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined';
import PermMediaOutlinedIcon from '@mui/icons-material/PermMediaOutlined';
import SearchIcon from '@mui/icons-material/Search';
import VideocamOutlinedIcon from '@mui/icons-material/VideocamOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardActionArea from '@mui/material/CardActionArea';
import Chip from '@mui/material/Chip';
import InputAdornment from '@mui/material/InputAdornment';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { EmptyState, ErrorText, Loading, Muted } from '../ui';

const PAGE_SIZE = 48;

// A small preview: the image itself (resized by the server), or an icon + file type badge.
export function AssetThumb({ asset, size = 160 }: { asset: Asset; size?: number }) {
  if (asset.kind === 'image') {
    return (
      <Box component="img" src={`${asset.fileUrl}?w=${size * 2}&h=${size * 2}&fit=cover&format=webp`} alt={asset.alt || asset.title} loading="lazy"
        sx={{ display: 'block', width: '100%', height: '100%', objectFit: 'cover' }} />
    );
  }
  const Icon = asset.kind === 'video' ? VideocamOutlinedIcon : asset.kind === 'audio' ? AudioFileOutlinedIcon : InsertDriveFileOutlinedIcon;
  return (
    <Stack
      component="span"
      spacing={0.5}
      sx={{ width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center', bgcolor: 'background.default', color: 'text.secondary' }}
    >
      <Icon fontSize="medium" sx={{ color: 'primary.main', opacity: 0.75 }} aria-hidden="true" />
      <Typography component="span" variant="caption" sx={{ fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
        {ASSET_TYPES[asset.contentType]?.ext ?? 'file'}
      </Typography>
    </Stack>
  );
}

// The project's assets as a grid, with search, kind, tag and nested folder filters and uploading
// (button or drag and drop; into the folder shown). `onPick` is called with the asset clicked.
export function AssetLibrary({ projectId, kind, canUpload, onPick, pickUploaded = false, reloadKey = 0, folder: shownFolder, onFolderChange, folderActions }: {
  projectId: string;
  kind?: AssetKind;                 // only this kind (an "images only" field)
  canUpload: boolean;
  onPick: (a: Asset) => void;
  pickUploaded?: boolean;           // a single file uploaded here is picked at once (a field's picker)
  reloadKey?: number;               // change it to reload the list
  folder?: string;                  // the folder shown ('' all, 'none', or an id), when the parent keeps it
  onFolderChange?: (folder: string) => void;
  folderActions?: (folder: AssetFolder | null, folders: AssetFolder[]) => ReactNode;   // buttons for the folder shown (the Assets tab's)
}) {
  const [ownFolder, setOwnFolder] = useState('');
  const folder = shownFolder ?? ownFolder;
  const setFolder = (f: string) => { (onFolderChange ?? setOwnFolder)(f); setOffset(0); };
  const [search, setSearch] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [filter, setFilter] = useState<AssetKind | ''>(kind ?? '');
  const [offset, setOffset] = useState(0);
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const q = useDebounced(search.trim(), 300);
  const tag = useDebounced(tagInput.trim(), 300);

  const query = new URLSearchParams({
    limit: String(PAGE_SIZE),
    offset: String(offset),
    ...(q && { q }),
    ...(tag && { tag }),
    ...(filter && { kind: filter }),
    ...(folder && { folder }),
  });
  const list = useApi<AssetList>(`/projects/${projectId}/assets?${query}&r=${reloadKey}`);
  const folders = useApi<AssetFolderList>(`/projects/${projectId}/asset-folders?r=${reloadKey}`);
  const folderItems = folders.data?.items ?? [];
  const orderedFolders = orderFoldersTree(folderItems);
  const current = folderItems.find(f => f.id === folder) ?? null;
  const uploadPath = `/projects/${projectId}/assets${current ? `?folder=${current.id}` : ''}`;

  async function upload(files: FileList | File[]) {
    setError('');
    const all = [...files];
    setUploading(n => n + all.length);
    const results = await Promise.allSettled(all.map(f => uploadFile<Asset>(uploadPath, f)));
    setUploading(n => n - all.length);
    const failed = results.flatMap((r, i) => (r.status === 'rejected' ? [`${all[i]!.name}: ${errorMessage(r.reason)}`] : []));
    if (failed.length) setError(failed.join(' · '));
    setOffset(0);
    list.reload();
    folders.reload();
    const done = results.filter((r): r is PromiseFulfilledResult<Asset> => r.status === 'fulfilled').map(r => r.value);
    if (pickUploaded && done.length === 1 && all.length === 1 && (!kind || done[0]!.kind === kind)) onPick(done[0]!);
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (canUpload && e.dataTransfer.files.length) void upload(e.dataTransfer.files);
  };

  const total = list.data?.total ?? 0;
  // Files deleted from the last page: go back to the last page that has files.
  if (list.data && pageOffset(offset, PAGE_SIZE, total) !== offset) setOffset(pageOffset(offset, PAGE_SIZE, total));
  return (
    <Stack
      spacing={2}
      onDragOver={e => { if (canUpload) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      // A dashed outline while files are dragged over (the border is always there, so nothing moves).
      sx={{
        border: 2,
        borderStyle: 'dashed',
        borderColor: dragging ? 'primary.main' : 'transparent',
        bgcolor: dragging ? 'action.selected' : 'transparent',
        borderRadius: 2.5,
        transition: 'border-color 150ms ease, background-color 150ms ease',
      }}
    >
      <Box sx={{ p: 1.5, borderRadius: 2, bgcolor: 'background.default', border: 1, borderColor: 'divider' }}>
        <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField
            type="search"
            label="Search files"
            value={search}
            onChange={e => { setSearch(e.target.value); setOffset(0); }}
            sx={{ bgcolor: 'background.paper', borderRadius: 1 }}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon fontSize="small" sx={{ color: 'text.disabled' }} />
                  </InputAdornment>
                ),
              },
            }}
          />
          <TextField
            type="search"
            label="Filter by tag"
            value={tagInput}
            onChange={e => { setTagInput(e.target.value); setOffset(0); }}
            sx={{ width: 150, bgcolor: 'background.paper', borderRadius: 1 }}
          />
          {!kind && (
            <TextField select label="Show" value={filter} onChange={e => { setFilter(e.target.value as AssetKind | ''); setOffset(0); }} sx={{ minWidth: 140, bgcolor: 'background.paper', borderRadius: 1 }}
              slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
              <MenuItem value="">All files</MenuItem>
              <MenuItem value="image">Images</MenuItem>
              <MenuItem value="video">Videos</MenuItem>
              <MenuItem value="audio">Audio</MenuItem>
              <MenuItem value="document">Documents</MenuItem>
            </TextField>
          )}
          <TextField select label="Folder" value={folders.data ? folder : ''} onChange={e => setFolder(e.target.value)} sx={{ minWidth: 180, bgcolor: 'background.paper', borderRadius: 1 }}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">All folders</MenuItem>
            <MenuItem value="none">No folder ({folders.data?.unfiled ?? 0})</MenuItem>
            {orderedFolders.map(f => (
              <MenuItem key={f.id} value={f.id}>
                {'\u00A0\u00A0'.repeat(f.depth)}{f.name} ({f.assets})
              </MenuItem>
            ))}
          </TextField>
          {folderActions?.(current, folderItems)}
          {canUpload && (
            <>
              <input ref={input} type="file" multiple hidden aria-label="Files to upload" accept={acceptedAssetTypes(kind)}
                onChange={e => { if (e.target.files?.length) void upload(e.target.files); e.target.value = ''; }} />
              <Button variant="contained" startIcon={<CloudUploadOutlinedIcon fontSize="small" />} onClick={() => input.current?.click()} disabled={uploading > 0}>
                {uploading ? `Uploading ${uploading}…` : 'Upload files'}
              </Button>
              <Muted>or drop files here</Muted>
            </>
          )}
        </Stack>
      </Box>
      <ErrorText>{error || list.error}</ErrorText>
      {list.loading && !list.data && <Loading />}
      {list.data?.total === 0 && (
        <EmptyState icon={<PermMediaOutlinedIcon fontSize="small" />}>
          {q || tag || filter ? 'No files match.' : folder ? 'No files in this folder.' : 'No files yet.'}
        </EmptyState>
      )}

      <Box component="ul" sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 1.75, listStyle: 'none', m: 0, p: 0 }}>
        {list.data?.items.map(a => (
          <li key={a.id}>
            <Card
              sx={{
                overflow: 'hidden',
                transition: 'border-color 150ms ease, transform 150ms ease',
                '&:hover': { borderColor: 'primary.main', transform: 'translateY(-1px)' },
              }}
            >
              <CardActionArea onClick={() => onPick(a)} aria-label={`${a.title}, ${a.filename}`}>
                <Box component="span" sx={{ display: 'block', height: 120, borderBottom: 1, borderColor: 'divider' }}><AssetThumb asset={a} /></Box>
                <Typography component="span" variant="body2" noWrap sx={{ display: 'block', fontWeight: 500, px: 1.25, pt: 1 }}>{a.title}</Typography>
                <Typography component="span" variant="caption" color="text.secondary" noWrap sx={{ display: 'block', px: 1.25, pb: a.tags?.length ? 0.5 : 1, fontVariantNumeric: 'tabular-nums' }}>
                  {a.width ? `${a.width}×${a.height} · ` : ''}{formatBytes(a.size)}
                </Typography>
                {a.tags?.length > 0 && (
                  <Stack component="span" direction="row" spacing={0.5} sx={{ px: 1.25, pb: 1, flexWrap: 'wrap', gap: 0.5 }}>
                    {a.tags.slice(0, 3).map(t => (
                      <Chip key={t} label={t} size="small" variant="outlined" sx={{ height: 20, '& .MuiChip-label': { px: 0.75, fontSize: '0.7rem' } }} />
                    ))}
                  </Stack>
                )}
              </CardActionArea>
            </Card>
          </li>
        ))}
      </Box>

      {total > PAGE_SIZE && (
        <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
          <Typography variant="body2" color="text.secondary">{pageRange(offset, PAGE_SIZE, total)}</Typography>
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" disabled={offset === 0} onClick={() => setOffset(o => Math.max(0, o - PAGE_SIZE))}>Previous</Button>
            <Button variant="outlined" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(o => o + PAGE_SIZE)}>Next</Button>
          </Stack>
        </Stack>
      )}
    </Stack>
  );
}
