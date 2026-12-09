// The entry's PDF, Word and Markdown exports: the Export menu in the editor's top bar, the notice
// that follows an export until its file can be downloaded, and the list of recent exports
// in the history drawer.
import { useState } from 'react';
import { FILE_TEMPLATE_KINDS, OUTPUT_FORMATS, OUTPUT_FORMAT_LABELS as FORMAT_LABEL, templateFormats, type OutputFormat, type TemplateKind } from '@opencms/shared';
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Link from '@mui/material/Link';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Snackbar from '@mui/material/Snackbar';
import Typography from '@mui/material/Typography';
import { ErrorText, Loading, Muted } from '../../components/ui';
import type { DocumentExport } from '../../types/api';
import { isPendingExport, type useEntryExports } from './useEntryExports';

const downloadUrl = (projectId: string, e: DocumentExport) => `/api/projects/${projectId}/exports/${e.id}/download`;

// Export ▾ → Export PDF / Word / Markdown, with the template (and language) the file is
// made from: the one shown, chosen in the document view or the Preview (`hint` says where).
// A Markdown export is the .md file, or a zip of it and a folder of its pictures when it shows any.
export function ExportMenu({ templateName, templateKind, localeName, hint, onExport }: {
  templateName: string | null;   // null while the templates load
  templateKind?: TemplateKind;   // Word and Markdown templates make only their own kind of file
  localeName?: string;           // another than the default language
  hint: string;
  onExport: (format: OutputFormat) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const pick = (format: OutputFormat) => { setAnchor(null); onExport(format); };
  const formats = templateFormats(templateKind);
  const fileKind = templateKind === 'docx' || templateKind === 'markdown' ? FILE_TEMPLATE_KINDS[templateKind].label : null;
  return (
    <>
      <Button
        id="export-button"
        variant="outlined"
        endIcon={<ArrowDropDownIcon />}
        aria-haspopup="true"
        aria-controls={anchor ? 'export-menu' : undefined}
        aria-expanded={anchor ? 'true' : undefined}
        onClick={e => setAnchor(e.currentTarget)}
      >
        Export
      </Button>
      <Menu
        id="export-menu"
        anchorEl={anchor}
        open={!!anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ list: { 'aria-labelledby': 'export-button' } }}
      >
        <Typography component="li" role="none" variant="caption" color="text.secondary" sx={{ display: 'block', px: 2, pb: 1, maxWidth: 300 }}>
          {templateName === null ? 'Loading templates…' : <>From “{templateName}”{localeName ? `, in ${localeName}` : ''}. {hint}</>}
        </Typography>
        {OUTPUT_FORMATS.map(format => (
          <MenuItem key={format} disabled={templateName === null || !formats.includes(format)} onClick={() => pick(format)}>
            <ListItemText
              primary={`Export ${FORMAT_LABEL[format]}`}
              secondary={!formats.includes(format) ? `${fileKind} templates make ${fileKind} files only` : format === 'md' ? 'A zip when it has pictures' : undefined}
            />
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

// Follows the export just made: being made, then a link to its file (or why it failed).
export function ExportNotice({ projectId, made, onClose }: {
  projectId: string;
  made: DocumentExport | null;   // its latest state
  onClose: () => void;
}) {
  const label = made ? FORMAT_LABEL[made.format] : '';
  return (
    <Snackbar open={!!made} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
      {made ? (
        <Alert
          role="status"
          variant="filled"
          severity={made.status === 'failed' ? 'error' : made.status === 'done' ? 'success' : 'info'}
          onClose={onClose}
          action={made.status === 'done' ? (
            <Button component="a" href={downloadUrl(projectId, made)} download={made.filename} color="inherit" size="small" sx={{ fontWeight: 600 }}>
              Download {label}
            </Button>
          ) : undefined}
          sx={{ alignItems: 'center' }}
        >
          {made.status === 'done' ? `Your ${label} file is ready.`
            : made.status === 'failed' ? `The ${label} export failed: ${made.error ?? 'unknown error'}`
            : `Making the ${label} file…`}
        </Alert>
      ) : <span />}
    </Snackbar>
  );
}

// The history drawer's Exports: the latest exports, newest first, with their files.
export function ExportList({ projectId, exports }: { projectId: string; exports: ReturnType<typeof useEntryExports> }) {
  if (exports.loading && !exports.data) return <Loading />;
  if (exports.error) return <ErrorText>{exports.error}</ErrorText>;
  if (!exports.data?.length) return <Muted>No exports yet. Make one with Export at the top.</Muted>;
  return (
    <List disablePadding aria-label="Exports">
      {exports.data.map(e => (
        <ListItem key={e.id} divider disableGutters sx={{ justifyContent: 'space-between', gap: 2 }}>
          <Typography component="span" variant="body2">
            <Chip size="small" label={FORMAT_LABEL[e.format]} />{' '}
            <span>{e.templateName}</span>{' '}
            <Typography component="span" variant="body2" color="text.secondary">{new Date(e.createdAt).toLocaleString()}{e.createdBy.name && ` by ${e.createdBy.name}`}</Typography>
          </Typography>
          {e.status === 'done' && (
            <Link variant="body2" href={downloadUrl(projectId, e)} download={e.filename} sx={{ fontWeight: 500, flexShrink: 0 }}>
              Download {FORMAT_LABEL[e.format]}
            </Link>
          )}
          {isPendingExport(e) &&<Typography component="span" variant="body2" color="text.secondary" role="status">Generating…</Typography>}
          {e.status === 'failed' && <Typography component="span" variant="body2" color="error">{e.error}</Typography>}
          {e.status === 'expired' && (
            <Typography component="span" variant="body2" color="text.secondary" title="Its file was removed after the period your organization keeps exports">
              Expired — export again
            </Typography>
          )}
        </ListItem>
      ))}
    </List>
  );
}
