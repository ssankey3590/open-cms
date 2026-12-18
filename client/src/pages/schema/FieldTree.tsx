import { useState, type KeyboardEvent } from 'react';
import { FIELD_TYPES, FIELD_TYPE_INFO, ID_FIELD_TYPES, type BlockDef, type FieldDef, type FieldType } from '@opencms/shared';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import CloseIcon from '@mui/icons-material/Close';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import ContentPasteIcon from '@mui/icons-material/ContentPaste';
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
import type { CopiedField } from '../../utils/fieldClipboard';
import { inOuterList, pathKey, type FieldPath } from '../../utils/schemaTree';
import { dragRowSx, useDragReorder } from '../../utils/useDragReorder';

interface Props {
  schema: FieldDef[];
  selected: FieldPath | null;
  onSelect: (path: FieldPath) => void;
  onMove: (path: FieldPath, delta: -1 | 1) => void;
  onPlace: (path: FieldPath, after: number) => void;   // after: sibling index, -1 for first
  // Dragging into another list (into a group, or out of one): whether it may go there, and the move.
  canMoveTo: (from: FieldPath, parentPath: FieldPath) => boolean;
  onMoveTo: (from: FieldPath, parentPath: FieldPath, after: number) => void;
  onRemove: (path: FieldPath) => void;
  onAdd: (parentPath: FieldPath, type: FieldType) => void;
  // Copy and paste: the copied field (null: none), copying one (also Ctrl+C on the
  // selected field), pasting at the end of a list, and Ctrl+V (beside the selected field).
  clip: CopiedField | null;
  onCopy: (path: FieldPath) => void;
  onPaste: (parentPath: FieldPath) => void;
  onPasteHere: () => void;
  issueCounts: Map<string, number>;     // by pathKey
  titleIndex: number;                   // top-level index of the title field, -1 if none
  canEdit: boolean;
  allowGlobalFields: boolean;
  allowIdFields?: boolean;              // Auto ID fields: only in a content type's lists
  allowReferences?: boolean;            // not in a team section
  // The project's reusable blocks, which a blocks field can offer as block types (content types only).
  reusableBlocks?: { uid: string; title: string }[];
  onAddReusable?: (parentPath: FieldPath, uid: string) => void;
  // A block group's builder: its one top-level blocks field stays as it is.
  fixedTop?: boolean;
}

type Drag = ReturnType<typeof useDragReorder>;

// The reusable block a block type comes from (shared/reusableBlocks.ts), if any.
const sourceOf = (f: FieldDef) => (f as BlockDef).source;
// Whether a block type is one of its field's block group's options (shared/blockGroups.ts).
const fromGroup = (f: FieldDef) => !!(f as BlockDef).fromGroup;

function blockTypeLabel(f: FieldDef) {
  const source = sourceOf(f);
  const kind = source ? `Reusable block · v${source.version}` : 'Block type';
  return fromGroup(f) ? `From group · ${kind}` : kind;
}

export function FieldTree(props: Props) {
  const drag = useDragReorder(props.onPlace, props.canEdit, { allowed: props.canMoveTo, onMove: props.onMoveTo });
  // Ctrl+C / Ctrl+V (⌘ on a Mac) while the tree has the focus, but not in a text box or
  // with text selected, which copy and paste text as usual.
  const onKeyDown = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.repeat) return;
    if (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable="true"]')) return;
    const key = e.key.toLowerCase();
    if (key === 'c' && props.selected && document.getSelection()?.isCollapsed !== false) {
      e.preventDefault();
      props.onCopy(props.selected);
    } else if (key === 'v' && props.canEdit && props.clip) {
      e.preventDefault();
      props.onPasteHere();
    }
  };
  return (
    <Box onKeyDown={onKeyDown}>
      <Level {...props} drag={drag} fields={props.schema} parentPath={[]} parent={null} />
    </Box>
  );
}

// parent: the field whose children these are (null at the top level). A blocks field's
// children are its block types; inside a block type, another blocks field isn't allowed.
function Level(props: Props & { drag: Drag; fields: FieldDef[]; parentPath: FieldPath; parent: FieldDef | null; inBlock?: boolean; isBlockType?: boolean }) {
  const { fields, parentPath, selected, canEdit, parent, drag } = props;
  const blockTypes = parent?.type === 'blocks';
  // Which Auto ID fields (shared/autoIds.ts) may be added here: only directly into a list
  // of groups of a content type that isn't inside another list or a block type — an Auto
  // ID while the list has none, then a Parent ID and a Child IDs field alongside it.
  const idTypes: FieldType[] =
    !props.allowIdFields || !parent || parent.type !== 'group' || !parent.multiple || props.inBlock || inOuterList(props.schema, parentPath)
      ? []
      : fields.some(f => f.type === 'auto_id')
        ? [
          ...(fields.some(f => f.type === 'parent_id') ? [] : ['parent_id' as const]),
          ...(fields.some(f => f.type === 'child_ids') ? [] : ['child_ids' as const]),
        ]
        : ['auto_id' as const];
  return (
    <Box sx={parentPath.length ? { ml: 2.5, pl: 1.5, borderLeft: 1, borderColor: 'divider' } : undefined}>
      <Box component="ul" sx={{ display: 'grid', gap: 0.5, listStyle: 'none', m: 0, p: 0 }}>
        {fields.map((f, i) => {
          const path = [...parentPath, i];
          // A block group's options change in the group; the top field of a group's builder stays.
          const rowEditable = canEdit && !(blockTypes && fromGroup(f)) && !(props.fixedTop && parentPath.length === 0);
          const isSelected = selected !== null && pathKey(selected) === pathKey(path);
          const issues = props.issueCounts.get(pathKey(path)) ?? 0;
          return (
            <li key={`${i}-${f.uid}`}>
              <Stack
                direction="row"
                spacing={1}
                {...drag.rowProps(path)}
                sx={{
                  ...dragRowSx(drag.dropSide(path), drag.isDragged(path)),
                  alignItems: 'center', borderRadius: 1, px: 1, py: 0.75,
                  ...(isSelected
                    ? { bgcolor: 'action.selected', outline: 1, outlineColor: 'divider' }
                    : { '&:hover': { bgcolor: 'action.hover' } }),
                }}
              >
                {rowEditable && <DragIndicatorIcon fontSize="small" aria-hidden sx={{ color: 'text.disabled', cursor: 'grab', flexShrink: 0 }} />}
                {/* Browser tests find a field's button by the name in its first span. */}
                <ButtonBase
                  type="button"
                  onClick={() => props.onSelect(path)}
                  aria-current={isSelected || undefined}
                  sx={{ flex: 1, minWidth: 0, display: 'block', textAlign: 'left', typography: 'body2', borderRadius: 0.5 }}
                >
                  <Typography component="span" variant="body2" sx={{ fontWeight: 500 }}>
                    {f.displayName || <Box component="em" sx={{ color: 'text.disabled' }}>Unnamed</Box>}
                  </Typography>
                  <Typography component="span" variant="caption" color="text.disabled" sx={{ ml: 1 }}>{f.uid}</Typography>
                  <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                    {blockTypes ? blockTypeLabel(f) : FIELD_TYPE_INFO[f.type].label}{f.multiple ? ' · list' : ''}{f.required ? ' · required' : ''}{f.localized ? ' · translatable' : ''}{(f.type === 'text' || f.type === 'number') && f.unique ? ' · unique' : ''}
                  </Typography>
                  {parentPath.length === 0 && i === props.titleIndex && <Chip component="span" size="small" color="primary" variant="outlined" label="Title" sx={{ ml: 1, verticalAlign: 'middle' }} />}
                  {issues > 0 && <Chip component="span" size="small" color="warning" label={`${issues} issue${issues > 1 ? 's' : ''}`} sx={{ ml: 1, verticalAlign: 'middle' }} />}
                </ButtonBase>
                <Stack direction="row" sx={{ flexShrink: 0 }}>
                  {/* Copying works without edit rights too: to paste into another schema. */}
                  <IconButton size="small" aria-label={`Copy ${f.displayName}`} title="Copy" onClick={() => props.onCopy(path)}>
                    <ContentCopyIcon fontSize="small" />
                  </IconButton>
                  {rowEditable && (<>
                    <IconButton size="small" aria-label={`Move ${f.displayName} up`} title="Move up" disabled={i === 0} onClick={() => props.onMove(path, -1)}>
                      <ArrowUpwardIcon fontSize="small" />
                    </IconButton>
                    <IconButton size="small" aria-label={`Move ${f.displayName} down`} title="Move down" disabled={i === fields.length - 1} onClick={() => props.onMove(path, 1)}>
                      <ArrowDownwardIcon fontSize="small" />
                    </IconButton>
                    <IconButton size="small" color="error" aria-label={`Delete ${f.displayName}`} title="Delete" onClick={() => props.onRemove(path)}>
                      <CloseIcon fontSize="small" />
                    </IconButton>
                  </>)}
                </Stack>
              </Stack>
              {/* A reusable block's fields change in the reusable block: shown, not edited, here. */}
              {f.type === 'group' && <Level {...props} canEdit={canEdit && !(blockTypes && (sourceOf(f) || fromGroup(f)))} fields={f.fields} parentPath={path} parent={f} inBlock={props.inBlock || blockTypes} isBlockType={blockTypes} />}
              {f.type === 'blocks' && !f.library && <Level {...props} fields={f.blocks as FieldDef[]} parentPath={path} parent={f} inBlock />}
              {f.type === 'blocks' && f.library && (
                <Typography variant="caption" color="text.secondary" component="p" sx={{ ml: 4, mt: 0.25 }}>
                  Pages from the team’s sections{f.blocks.length ? `: ${f.blocks.map(b => b.displayName).join(', ')}` : ' (the team has none yet)'}
                </Typography>
              )}
            </li>
          );
        })}
      </Box>
      {canEdit && !(props.fixedTop && parentPath.length === 0) && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', mt: 1 }}>
          {blockTypes
            ? <>
              <Button variant="outlined" onClick={() => props.onAdd(parentPath, 'group')}>+ Add block type</Button>
              {props.reusableBlocks && props.reusableBlocks.length > 0 && props.onAddReusable && (
                <AddReusableBlock blocks={props.reusableBlocks} onAdd={uid => props.onAddReusable!(parentPath, uid)} />
              )}
            </>
            : <AddField onAdd={type => props.onAdd(parentPath, type)} allowGlobalFields={props.allowGlobalFields} allowBlocks={props.allowGlobalFields && !props.inBlock} allowReferences={props.allowReferences ?? true} idTypes={idTypes} into={parentPath.length === 0 ? null : props.isBlockType ? 'block' : 'group'} />}
          {/* Only a group (or another block type) can become a block type. */}
          {props.clip && (!blockTypes || props.clip.field.type === 'group') && (
            <PasteButton clip={props.clip} into={parent} onPaste={() => props.onPaste(parentPath)} />
          )}
        </Stack>
      )}
    </Box>
  );
}

// into: the group, block type or blocks field it goes into (null: the top level).
function PasteButton({ clip, into, onPaste }: { clip: CopiedField; into: FieldDef | null; onPaste: () => void }) {
  const name = clip.field.displayName || clip.field.uid;
  const label = `Paste “${name}”${into ? ` into ${into.displayName || into.uid}` : ''}`;
  return (
    <Button variant="outlined" startIcon={<ContentPasteIcon />} aria-label={label} title={label} onClick={onPaste} sx={{ maxWidth: '100%' }}>
      <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Paste “{name}”</Box>
    </Button>
  );
}

// One of the project's reusable blocks, as a block type of the blocks field.
function AddReusableBlock({ blocks, onAdd }: { blocks: { uid: string; title: string }[]; onAdd: (uid: string) => void }) {
  const [uid, setUid] = useState(blocks[0]!.uid);
  const chosen = blocks.some(b => b.uid === uid) ? uid : blocks[0]!.uid;
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
      <TextField select value={chosen} onChange={e => setUid(e.target.value)} slotProps={{ htmlInput: { 'aria-label': 'Reusable block to add' } }} sx={{ minWidth: 180 }}>
        {blocks.map(b => <MenuItem key={b.uid} value={b.uid}>{b.title}</MenuItem>)}
      </TextField>
      <Button variant="outlined" onClick={() => onAdd(chosen)}>+ Add reusable block</Button>
    </Stack>
  );
}

// allowBlocks: not inside a block type, and not in a global field.
// idTypes: the Auto ID fields that may be added to this list (none elsewhere).
// into: what the field is added to (null for the top level).
function AddField({ onAdd, allowGlobalFields, allowBlocks, allowReferences, idTypes, into }: { onAdd: (t: FieldType) => void; allowGlobalFields: boolean; allowBlocks: boolean; allowReferences: boolean; idTypes?: readonly FieldType[]; into: 'group' | 'block' | null }) {
  const [type, setType] = useState<FieldType>('text');
  const types = FIELD_TYPES.filter(t =>
    (t !== 'global_field' || allowGlobalFields) && (t !== 'blocks' || allowBlocks) && ((t !== 'reference' && t !== 'taxonomy') || allowReferences)
    && (!ID_FIELD_TYPES.includes(t) || idTypes?.includes(t)));
  // A type that stops being offered (the list's one Auto ID was added) falls back to Text.
  const shown = types.includes(type) ? type : 'text';
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
      <TextField
        select
        value={shown}
        onChange={e => setType(e.target.value as FieldType)}
        slotProps={{ htmlInput: { 'aria-label': into ? `Field type to add to ${into}` : 'Field type to add' } }}
        sx={{ minWidth: 180 }}
      >
        {types.map(t => <MenuItem key={t} value={t}>{FIELD_TYPE_INFO[t].label}</MenuItem>)}
      </TextField>
      <Button variant="outlined" onClick={() => onAdd(type)}>+ Add field{into ? ` to ${into}` : ''}</Button>
    </Stack>
  );
}