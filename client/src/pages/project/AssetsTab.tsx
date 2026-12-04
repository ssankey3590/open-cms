import { useState } from 'react';
import { AssetDetails } from '../../components/assets/AssetDetails';
import { AssetLibrary } from '../../components/assets/AssetLibrary';
import Box from '@mui/material/Box';
import { Card, Muted } from '../../components/ui';
import type { ProjectAccess } from '../../types/api';

// The project's files: images and documents that asset fields use.
export function AssetsTab({ projectId, access }: { projectId: string; access: ProjectAccess }) {
  const can = (p: string) => access.permissions.includes(p as never);
  const [open, setOpen] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  return (
    <Card title="Assets">
      <Box sx={{ mb: 2 }}><Muted>Images and documents for entries’ file fields. Websites get them through signed links in the Delivery API.</Muted></Box>
      <AssetLibrary projectId={projectId} canUpload={can('assets.upload')} onPick={a => setOpen(a.id)} reloadKey={reloadKey} />
      <AssetDetails
        projectId={projectId}
        assetId={open}
        canEdit={can('assets.upload')}
        // The server decides finally (uploaders may delete their own files).
        canDelete={() => can('assets.delete.any') || can('assets.upload')}
        onChanged={() => setReloadKey(k => k + 1)}
        onClose={() => setOpen(null)}
      />
    </Card>
  );
}
