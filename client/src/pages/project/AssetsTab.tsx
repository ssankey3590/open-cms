import { useState } from 'react';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import PermMediaOutlinedIcon from '@mui/icons-material/PermMediaOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import { AssetDetails } from '../../components/assets/AssetDetails';
import { AssetFolderActions } from '../../components/assets/AssetFolderActions';
import { AssetLibrary } from '../../components/assets/AssetLibrary';
import { AssetTrashView } from '../../components/assets/AssetTrashView';
import { Card, Muted } from '../../components/ui';
import type { ProjectAccess } from '../../types/api';

// The project's files: images, video, audio and documents that asset fields use, plus Asset Trash.
export function AssetsTab({ projectId, access }: { projectId: string; access: ProjectAccess }) {
  const can = (p: string) => access.permissions.includes(p as never);
  const [view, setView] = useState<'library' | 'trash'>('library');
  const [open, setOpen] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [folder, setFolder] = useState('');      // '' all files, 'none', or a folder's id

  return (
    <Card
      title={view === 'trash' ? 'Asset Trash' : 'Assets'}
      actions={
        <Stack direction="row" spacing={1}>
          <Button
            size="small"
            variant={view === 'library' ? 'contained' : 'outlined'}
            startIcon={<PermMediaOutlinedIcon fontSize="small" />}
            onClick={() => setView('library')}
          >
            Library
          </Button>
          <Button
            size="small"
            variant={view === 'trash' ? 'contained' : 'outlined'}
            startIcon={<DeleteOutlineIcon fontSize="small" />}
            onClick={() => setView('trash')}
          >
            Trash
          </Button>
        </Stack>
      }
    >
      {view === 'trash' ? (
        <AssetTrashView projectId={projectId} onChanged={() => setReloadKey(k => k + 1)} />
      ) : (
        <>
          <Box sx={{ mb: 2 }}>
            <Muted>Images, video, audio and documents for entries’ file fields. Websites get them through signed links in the Delivery API.</Muted>
          </Box>
          <AssetLibrary projectId={projectId} canUpload={can('assets.upload')} onPick={a => setOpen(a.id)} reloadKey={reloadKey}
            folder={folder} onFolderChange={setFolder}
            folderActions={(current, folders) => can('assets.upload') && (
              <AssetFolderActions projectId={projectId} folder={current} folders={folders}
                onChanged={show => { if (show !== undefined) setFolder(show); setReloadKey(k => k + 1); }} />
            )} />
          <AssetDetails
            projectId={projectId}
            assetId={open}
            canEdit={can('assets.upload')}
            // The server decides finally (uploaders may delete their own files).
            canDelete={() => can('assets.delete.any') || can('assets.upload')}
            onChanged={() => setReloadKey(k => k + 1)}
            onClose={() => setOpen(null)}
          />
        </>
      )}
    </Card>
  );
}
