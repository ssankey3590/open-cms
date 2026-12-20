import { Link as RouterLink } from 'react-router-dom';
import { TRASH_RETENTION_DAYS } from '@opencms/shared';
import CloseIcon from '@mui/icons-material/Close';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Drawer from '@mui/material/Drawer';
import IconButton from '@mui/material/IconButton';
import Link from '@mui/material/Link';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { Dialog, ErrorText, Loading, Muted } from '../../components/ui';
import type { IncomingReferencesResponse } from '../../types/api';
import { stageColor } from './stages';

// Drawer listing every live entry in the project that links to this entry ("Where used").
export function EntryReferencesDrawer({
  open,
  projectId,
  data,
  loading,
  error,
  onClose,
}: {
  open: boolean;
  projectId: string;
  data: IncomingReferencesResponse | null;
  loading: boolean;
  error: string;
  onClose: () => void;
}) {
  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={onClose}
      slotProps={{ paper: { role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'where-used-title', sx: { width: { xs: '100%', sm: 480 } } } }}
    >
      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', px: 2, py: 1, borderBottom: 1, borderColor: 'divider' }}>
        <Typography id="where-used-title" variant="h6" component="h2">Where used</Typography>
        <IconButton aria-label="Close where used" title="Close" onClick={onClose}><CloseIcon /></IconButton>
      </Stack>
      <Box sx={{ p: 2, overflowY: 'auto' }}>
        <Muted>Live entries in this project that link to this entry through a reference field.</Muted>
        {loading && !data && <Loading />}
        <ErrorText>{error}</ErrorText>
        {data && data.items.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            No other live entries reference this entry.
          </Typography>
        )}
        {data && data.items.length > 0 && (
          <List disablePadding aria-label="Referencing entries" sx={{ mt: 1 }}>
            {data.items.map(item => (
              <ListItem key={item.id} divider disableGutters sx={{ display: 'block', py: 1.5 }}>
                <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <Link
                    component={RouterLink}
                    to={`/projects/${projectId}/entries/${item.id}`}
                    underline="hover"
                    onClick={onClose}
                    sx={{ fontWeight: 500 }}
                  >
                    {item.title || 'Untitled'}
                  </Link>
                  <Chip size="small" label={item.contentType.title} />
                  <Chip size="small" color={stageColor(item.workflowStage)} label={item.stageName} />
                </Stack>
                <Stack direction="row" spacing={1} useFlexGap sx={{ mt: 0.75, alignItems: 'center', flexWrap: 'wrap' }}>
                  {item.paths.length > 0 && (
                    <Typography variant="caption" color="text.secondary">
                      Field{item.paths.length === 1 ? '' : 's'}: {item.paths.join(', ')}
                    </Typography>
                  )}
                  {item.publishedIn.map(env => (
                    <Chip key={env} size="small" variant="outlined" color="success" label={env} />
                  ))}
                </Stack>
              </ListItem>
            ))}
          </List>
        )}
      </Box>
    </Drawer>
  );
}

// Confirmation dialog shown before moving an entry to the Trash when other live entries link to it.
export function TrashReferenceWarningDialog({
  open,
  projectId,
  title,
  references,
  busy,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  projectId: string;
  title: string;
  references: IncomingReferencesResponse;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog
      open={open}
      title="Move entry to the Trash?"
      onClose={onCancel}
      actions={(
        <>
          <Button variant="outlined" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button variant="contained" color="error" onClick={onConfirm} disabled={busy}>Move to Trash anyway</Button>
        </>
      )}
    >
      <Stack spacing={2}>
        <Alert severity="warning">
          {references.total} live {references.total === 1 ? 'entry links' : 'entries link'} to “{title || 'Untitled'}”.
          Moving it to the Trash will break those links until it is restored or they are updated.
        </Alert>
        <List disablePadding dense aria-label="Entries that link to this entry">
          {references.items.slice(0, 10).map(item => (
            <ListItem key={item.id} disableGutters divider>
              <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                <Link component={RouterLink} to={`/projects/${projectId}/entries/${item.id}`} underline="hover" onClick={onCancel}>
                  {item.title || 'Untitled'}
                </Link>
                <Typography variant="caption" color="text.secondary">
                  ({item.contentType.title}{item.paths.length ? ` · ${item.paths.join(', ')}` : ''})
                </Typography>
              </Stack>
            </ListItem>
          ))}
        </List>
        {references.total > 10 && (
          <Typography variant="caption" color="text.secondary">
            And {references.total - 10} more…
          </Typography>
        )}
        <Muted>
          It leaves every environment immediately and can be restored from the Trash for {TRASH_RETENTION_DAYS} days before it’s deleted for good.
        </Muted>
      </Stack>
    </Dialog>
  );
}
