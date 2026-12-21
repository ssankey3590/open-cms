import { useState } from 'react';
import { BLOCK_TYPES, BLOCK_TYPE_LABELS, hasChildren, type BlockType, type TemplateBlock } from '@opencms/shared';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import CloseIcon from '@mui/icons-material/Close';
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { blockKey, blockOnlyLabel, blockSummary, type BlockPath } from '../../utils/blockTree';
import { dragRowSx, useDragReorder } from '../../utils/useDragReorder';

interface Props {
  layout: TemplateBlock[];
  selected: BlockPath | null;
  onSelect: (path: BlockPath) => void;
  onMove: (path: BlockPath, delta: -1 | 1) => void;
  onPlace: (path: BlockPath, after: number) => void;   // after: sibling index, -1 for first
  onRemove: (path: BlockPath) => void;
  onAdd: (parent: BlockPath, type: BlockType) => void;
  issueCounts: Map<string, number>;   // by blockKey
  canEdit: boolean;
}

type Drag = ReturnType<typeof useDragReorder>;

export function BlockTree(props: Props) {
  const drag = useDragReorder(props.onPlace, props.canEdit);
  return <Level {...props} drag={drag} blocks={props.layout} parent={[]} />;
}

function Level(props: Props & { drag: Drag; blocks: TemplateBlock[]; parent: BlockPath }) {
  const { blocks, parent, selected, canEdit, drag } = props;
  return (
    <Box sx={parent.length ? { ml: 2.5, pl: 1.5, borderLeft: 1, borderColor: 'divider' } : undefined}>
      <Stack component="ul" spacing={0.5} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {blocks.map((b, i) => {
          const path = [...parent, i];
          const isSelected = selected !== null && blockKey(selected) === blockKey(path);
          const issues = props.issueCounts.get(blockKey(path)) ?? 0;
          const summary = blockSummary(b);
          const only = blockOnlyLabel(b);
          return (
            <li key={i}>
              <Stack
                direction="row"
                spacing={1}
                {...drag.rowProps(path)}
                sx={{
                  ...dragRowSx(drag.dropSide(path), drag.isDragged(path)),
                  alignItems: 'center',
                  borderRadius: 1,
                  px: 1,
                  py: 0.5,
                  border: 1,
                  borderColor: isSelected ? 'divider' : 'transparent',
                  ...(isSelected ? { bgcolor: 'action.selected' } : { '&:hover': { bgcolor: 'action.hover' } }),
                }}
              >
                {canEdit && <DragIndicatorIcon fontSize="small" aria-hidden sx={{ color: 'text.disabled', cursor: 'grab', flexShrink: 0 }} />}
                <ButtonBase
                  onClick={() => props.onSelect(path)}
                  aria-current={isSelected || undefined}
                  sx={{ flex: 1, minWidth: 0, justifyContent: 'flex-start', textAlign: 'left', borderRadius: 1, py: 0.5 }}
                >
                  <Typography variant="body2" noWrap component="span" sx={{ minWidth: 0 }}>{summary}</Typography>
                  {only && <Chip size="small" color="primary" variant="outlined" label={only} sx={{ ml: 1 }} />}
                  {issues > 0 && <Chip size="small" color="warning" label={`${issues} issue${issues > 1 ? 's' : ''}`} sx={{ ml: 1 }} />}
                </ButtonBase>
                {canEdit && (
                  <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0 }}>
                    <IconButton size="small" aria-label={`Move block ${blockKey(path)} up`} title="Move up" disabled={i === 0} onClick={() => props.onMove(path, -1)}>
                      <ArrowUpwardIcon fontSize="small" />
                    </IconButton>
                    <IconButton size="small" aria-label={`Move block ${blockKey(path)} down`} title="Move down" disabled={i === blocks.length - 1} onClick={() => props.onMove(path, 1)}>
                      <ArrowDownwardIcon fontSize="small" />
                    </IconButton>
                    <IconButton size="small" color="error" aria-label={`Delete block ${blockKey(path)}`} title="Delete" onClick={() => props.onRemove(path)}>
                      <CloseIcon fontSize="small" />
                    </IconButton>
                  </Stack>
                )}
              </Stack>
              {hasChildren(b) && <Level {...props} blocks={b.children} parent={path} />}
            </li>
          );
        })}
      </Stack>
      {canEdit && <AddBlock onAdd={type => props.onAdd(parent, type)} inside={parent.length > 0} />}
    </Box>
  );
}

function AddBlock({ onAdd, inside }: { onAdd: (t: BlockType) => void; inside: boolean }) {
  const [type, setType] = useState<BlockType>('text');
  return (
    <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', mt: 1 }}>
      <TextField select value={type} onChange={e => setType(e.target.value as BlockType)} sx={{ minWidth: { xs: 140, sm: 200 }, flex: { xs: '1 1 140px', sm: '0 0 auto' } }}
        slotProps={{ htmlInput: { 'aria-label': inside ? 'Block type to add inside' : 'Block type to add' } }}>
        {BLOCK_TYPES.map(t => <MenuItem key={t} value={t}>{BLOCK_TYPE_LABELS[t]}</MenuItem>)}
      </TextField>
      <Button variant="outlined" sx={{ whiteSpace: 'nowrap' }} onClick={() => onAdd(type)}>+ Add block{inside ? ' inside' : ''}</Button>
    </Stack>
  );
}
