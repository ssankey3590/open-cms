import { useMemo, useState } from 'react';
import type { TemplateBlock } from '@opencms/shared';
import AddIcon from '@mui/icons-material/Add';
import CheckIcon from '@mui/icons-material/Check';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import SearchIcon from '@mui/icons-material/Search';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { Card, Muted } from '../../components/ui';
import {
  blockVariableAction,
  filterVariables,
  type TemplateVariable,
  type TemplateVariablesCatalog,
} from '../../utils/templatePaths';

interface Props {
  catalog: TemplateVariablesCatalog;
  selectedBlock?: TemplateBlock;
  canEdit: boolean;
  onApply?: (variable: TemplateVariable) => void;
}

function hintFor(block: TemplateBlock | undefined, canEdit: boolean): string {
  if (!canEdit || !block) {
    return 'All available fields and lists for this content type. Click Copy to use any variable in a block.';
  }
  switch (block.type) {
    case 'repeat':
      return 'Click any list below to set “For each item of”, or copy a placeholder for blocks inside this loop.';
    case 'list':
    case 'diagram':
      return 'Click any list below to select it for this block, or copy any variable.';
    case 'table':
      return block.rows
        ? 'Fixed rows table: click Copy to use any variable placeholder in a cell.'
        : 'Click any list below to bind this table’s rows, or copy a row/field placeholder for a column.';
    case 'heading':
    case 'text':
      return 'Click any field or loop variable to insert {{path}} directly into the selected block.';
    case 'if':
    case 'richText':
    case 'image':
    case 'tableField':
      return 'Click a variable below to set the selected block’s field, or copy its placeholder.';
    default:
      return 'All available variables for this content type. Click Copy to paste into any block or page header/footer.';
  }
}

// Always-displayed reference of every variable available in the template editor:
// in-scope loop aliases, list fields (for Repeat / List / Table / Diagram), scalar/nested
// fields (for {{placeholders}} and conditions), and page variables.
export function VariablesPanel({ catalog, selectedBlock, canEdit, onApply }: Props) {
  const [query, setQuery] = useState('');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const filtered = useMemo(() => filterVariables(catalog, query), [catalog, query]);
  const totalCount = catalog.inScope.length + catalog.lists.length + catalog.fields.length + catalog.special.length;
  const shownCount = filtered.inScope.length + filtered.lists.length + filtered.fields.length + filtered.special.length;

  function copyVariable(v: TemplateVariable) {
    const text = v.kind === 'list' ? v.path : `{{${v.path}}}`;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedPath(v.path);
    window.setTimeout(() => setCopiedPath(curr => (curr === v.path ? null : curr)), 1600);
  }

  function renderSection(title: string, items: TemplateVariable[], accent = false) {
    if (items.length === 0) return null;
    return (
      <Box>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 0.75 }}>
          <Typography variant="caption" component="h3" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: accent ? 'primary.main' : 'text.secondary' }}>
            {title}
          </Typography>
          <Chip size="small" label={items.length} sx={{ height: 18, fontSize: '0.7rem' }} />
        </Stack>
        <Stack component="ul" spacing={0.5} sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {items.map(v => {
            const action = canEdit && onApply ? blockVariableAction(selectedBlock, v) : { kind: 'copy' as const, label: 'Copy' };
            const isCopied = copiedPath === v.path;
            const displayCode = v.kind === 'list' ? v.path : `{{${v.path}}}`;
            return (
              <Box
                key={`${title}:${v.path}`}
                component="li"
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 1,
                  px: 1,
                  py: 0.6,
                  borderRadius: 1.5,
                  border: 1,
                  borderColor: accent ? 'primary.light' : 'divider',
                  bgcolor: accent ? 'action.selected' : 'background.default',
                  transition: 'background-color 120ms ease, border-color 120ms ease',
                  '&:hover': { bgcolor: 'action.hover' },
                }}
              >
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                    <Typography variant="body2" sx={{ fontWeight: 500, lineHeight: 1.3 }}>
                      {v.label}
                    </Typography>
                    <Chip
                      size="small"
                      variant="outlined"
                      color={v.kind === 'list' ? 'primary' : 'default'}
                      label={v.fieldType}
                      sx={{ height: 18, fontSize: '0.68rem' }}
                    />
                  </Stack>
                  <Typography
                    component="code"
                    variant="caption"
                    sx={{ display: 'block', fontFamily: 'monospace', color: 'text.secondary', mt: 0.15, wordBreak: 'break-all' }}
                  >
                    {displayCode}
                  </Typography>
                  {v.blockTypes && v.blockTypes.length > 0 && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>
                      Block types: {v.blockTypes.map(bt => `${bt.displayName} (${bt.uid})`).join(', ')}
                    </Typography>
                  )}
                </Box>
                <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0, alignItems: 'center' }}>
                  {action.kind !== 'copy' && onApply && (
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<AddIcon sx={{ fontSize: 15 }} />}
                      onClick={() => onApply(v)}
                      sx={{ py: 0.25, px: 1, minHeight: 28, fontSize: '0.75rem' }}
                    >
                      {action.label}
                    </Button>
                  )}
                  <Tooltip title={isCopied ? 'Copied' : `Copy ${displayCode}`}>
                    <IconButton
                      size="small"
                      aria-label={`Copy ${v.path}`}
                      color={isCopied ? 'success' : 'default'}
                      onClick={() => copyVariable(v)}
                    >
                      {isCopied ? <CheckIcon fontSize="small" /> : <ContentCopyIcon fontSize="small" />}
                    </IconButton>
                  </Tooltip>
                </Stack>
              </Box>
            );
          })}
        </Stack>
      </Box>
    );
  }

  return (
    <Card
      title="Variables"
      actions={<Chip size="small" variant="outlined" label={`${shownCount} of ${totalCount}`} />}
    >
      <Stack spacing={1.5}>
        <Muted>{hintFor(selectedBlock, canEdit)}</Muted>
        <TextField
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Filter variables by name, path, or type…"
          aria-label="Filter variables"
          fullWidth
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" color="action" />
                </InputAdornment>
              ),
            },
          }}
        />
        <Box sx={{ maxHeight: 340, overflowY: 'auto', pr: 0.5 }}>
          <Stack spacing={2}>
            {renderSection('In current loop', filtered.inScope, true)}
            {renderSection('Lists (for Repeat, List, Table & Diagram)', filtered.lists)}
            {renderSection('Fields (for placeholders & conditions)', filtered.fields)}
            {renderSection('Page variables (headers & footers)', filtered.special)}
            {shownCount === 0 && (
              <Muted>No variables match “{query}”.</Muted>
            )}
          </Stack>
        </Box>
        <Typography variant="caption" color="text.secondary">
          Tip: Add a fallback value after a bar, e.g. <Box component="code" sx={{ fontFamily: 'monospace' }}>{'{{field|—}}'}</Box>.
        </Typography>
      </Stack>
    </Card>
  );
}
