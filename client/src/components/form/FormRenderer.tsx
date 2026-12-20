// Renders a form for any (resolved) schema: one control per field type, lists for
// `multiple` fields, nested fieldsets for groups. Values follow the shape that
// @opencms/shared's initialValues() and buildEntryValidator() use; errors are keyed
// by dotted path ('contacts.0.email', see entryErrors()).
import { BLOCK_KEY, SCHEMA_LIMITS, idListOf, blockSections, initialBlock, initialItem, initialValues, isFieldVisible, isMarkdownField, markdownBlocks, sectionOf, sectionsWithProblems, slugify, type EntryValues, type FieldDef } from '@opencms/shared';
import { lazy, Suspense, useMemo, useRef, useTransition, useState, type ReactNode } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormGroup from '@mui/material/FormGroup';
import FormLabel from '@mui/material/FormLabel';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import AutorenewIcon from '@mui/icons-material/Autorenew';
import CloseIcon from '@mui/icons-material/Close';
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import { placeAfter } from '../../utils/reorder';
import { isoToLocalInput, localInputToIso } from '../../utils/scheduleTime';
import { dragRowSx, useDragReorder } from '../../utils/useDragReorder';
import { AssetInput } from './AssetInput';
import { BlockSectionsNav } from './BlockSectionsNav';
import { DiagramInput } from './DiagramInput';
import { AutoIdInput, ChildIdsInput, IdListFooter, ParentIdInput } from './IdFields';
import { IdItemContext, useAssignIds } from './idContext';
import { ReferenceInput } from './ReferenceInput';
import { RichTextView } from './RichTextView';
import { TableInput } from './TableInput';
import { TaxonomyInput } from './TaxonomyInput';

// The rich text editor is a separate chunk, loaded when a form has a rich text field.
const RichTextEditor = lazy(() => import('./RichTextEditor'));

interface Props {
  fields: FieldDef[];          // global fields already resolved (resolveSchema)
  values: EntryValues;
  onChange: (values: EntryValues) => void;
  errors?: Record<string, string>;
  disabled?: boolean;
  pathPrefix?: string;
}

export function FormRenderer({ fields, values, onChange, errors = {}, disabled, pathPrefix = '' }: Props) {
  const handleFieldChange = (f: FieldDef, v: unknown) => {
    const next: EntryValues = { ...values, [f.uid]: v };
    // Auto-update sibling slug fields that use this field as their slugSource,
    // while they are empty or still match the previously auto-generated slug.
    if (f.type === 'text' && !f.multiple && typeof v === 'string') {
      const prevSource = typeof values[f.uid] === 'string' ? (values[f.uid] as string) : '';
      for (const s of fields) {
        if (s.type === 'text' && !s.multiple && s.options?.format === 'slug' && s.options.slugSource === f.uid) {
          const maxLen = s.options.maxLength ?? SCHEMA_LIMITS.textMaxLength;
          const currentSlug = typeof values[s.uid] === 'string' ? (values[s.uid] as string) : '';
          const expectedPrev = prevSource ? slugify(prevSource, maxLen) : '';
          if (currentSlug === '' || currentSlug === expectedPrev) {
            next[s.uid] = slugify(v, maxLen);
          }
        }
      }
    }
    onChange(next);
  };

  return (
    <Stack spacing={2.5}>
      {fields.map((f, i) => {
        if (!isFieldVisible(f, values)) return null;
        const path = pathPrefix ? `${pathPrefix}.${f.uid}` : f.uid;
        const value = f.uid in values ? values[f.uid] : initialValues([f])[f.uid];
        const slugSourceField = f.type === 'text' && !f.multiple && f.options?.format === 'slug' && f.options.slugSource
          ? fields.find(s => s.uid === f.options!.slugSource)
          : undefined;
        const slugSourceValue = slugSourceField && typeof values[slugSourceField.uid] === 'string' ? (values[slugSourceField.uid] as string) : undefined;
        return (
          <FieldControl
            key={`${i}:${f.uid}`}   // uids can briefly collide while a schema is being edited
            field={f}
            path={path}
            value={value}
            onChange={v => handleFieldChange(f, v)}
            errors={errors}
            disabled={disabled}
            slugSource={slugSourceField ? { label: slugSourceField.displayName, value: slugSourceValue ?? '' } : undefined}
          />
        );
      })}
    </Stack>
  );
}

interface ControlProps {
  field: FieldDef;
  path: string;
  value: unknown;
  onChange: (value: unknown) => void;
  errors: Record<string, string>;
  disabled?: boolean;
  slugSource?: { label: string; value: string };
}

const inputId = (path: string) => `field-${path.replace(/\./g, '-')}`;

// A group's fields (or a list item that's a group) sit in a box of their own.
const groupBox = { border: 1, borderColor: 'divider', borderRadius: 1, p: 2 } as const;

function FieldControl(props: ControlProps) {
  const { field, path, errors } = props;
  const error = errors[path];
  const isFieldset = field.type === 'group' || field.type === 'blocks' || field.type === 'rich_text' || field.type === 'asset' || field.type === 'table' || field.type === 'diagram' || (field.multiple && field.type !== 'reference' && field.type !== 'taxonomy') || field.type === 'boolean';

  return (
    <Stack spacing={0.75}>
      {field.type !== 'boolean' && (
        <Label htmlFor={isFieldset ? undefined : inputId(path)} field={field} />
      )}
      {field.type === 'rich_text' ? (
        <Suspense fallback={<Typography variant="body2" color="text.secondary">Loading the editor…</Typography>}>
          <RichTextEditor value={props.value} onChange={props.onChange} label={field.displayName} disabled={props.disabled} invalid={!!error} />
        </Suspense>
      ) : field.type === 'blocks' ? (
        <BlocksControl {...props} />
      ) : field.type === 'table' ? (
        <TableInput field={field} path={path} value={props.value} onChange={props.onChange} errors={errors} disabled={props.disabled} />
      ) : field.type === 'diagram' ? (
        <DiagramInput field={field} value={props.value} onChange={props.onChange} disabled={props.disabled} />
      ) : field.type === 'asset' ? (
        <AssetInput field={field} value={props.value} onChange={props.onChange} disabled={props.disabled} />
      ) : field.type === 'taxonomy' ? (
        <TaxonomyInput field={field} value={props.value} onChange={props.onChange} disabled={props.disabled} id={inputId(path)} invalid={!!error} />
      ) : field.type === 'reference' ? (
        <ReferenceInput field={field} value={props.value} onChange={props.onChange} disabled={props.disabled} id={inputId(path)} invalid={!!error} />
      ) : field.type === 'auto_id' ? (
        <AutoIdInput field={field} value={props.value} onChange={props.onChange} disabled={props.disabled} id={inputId(path)} />
      ) : field.type === 'parent_id' ? (
        <ParentIdInput field={field} value={props.value} onChange={props.onChange} disabled={props.disabled} id={inputId(path)} invalid={!!error} />
      ) : field.type === 'child_ids' ? (
        <ChildIdsInput field={field} value={props.value} onChange={props.onChange} disabled={props.disabled} id={inputId(path)} />
      ) : field.multiple ? (
        field.type === 'select' ? <MultiSelect {...props} /> : <ListControl {...props} />
      ) : field.type === 'group' ? (
        <Box sx={groupBox}>
          <FormRenderer
            fields={field.fields}
            values={asObject(props.value)}
            onChange={props.onChange}
            errors={errors}
            disabled={props.disabled}
            pathPrefix={path}
          />
        </Box>
      ) : (
        <ScalarInput {...props} id={inputId(path)} invalid={!!error} />
      )}
      {field.helpText && <Typography variant="caption" color="text.secondary">{field.helpText}</Typography>}
      {error && <Typography role="alert" variant="caption" color="error">{error}</Typography>}
    </Stack>
  );
}

// The label's id names a select's combobox (MUI's Select points `htmlFor`'s id at a hidden input).
function Label({ field, htmlFor }: { field: FieldDef; htmlFor?: string }) {
  const sx = { fontWeight: 500, color: 'text.primary' } as const;
  return htmlFor
    ? <FormLabel htmlFor={htmlFor} id={`${htmlFor}-label`} required={field.required} sx={sx}>{field.displayName}</FormLabel>
    : <FormLabel component="span" required={field.required} sx={sx}>{field.displayName}</FormLabel>;
}

// A Markdown field's input, with a box to show it formatted below as it's typed: what
// documents print (markdownBlocks). Other fields' inputs as they are.
function WithMarkdownPreview({ field, value, children }: { field: FieldDef; value: unknown; children: ReactNode }) {
  const [preview, setPreview] = useState(false);
  const text = asString(value);
  const blocks = useMemo(() => (preview ? markdownBlocks(text, { inline: field.type === 'text' }) : []), [preview, text, field.type]);
  if (!isMarkdownField(field)) return children;
  return (
    <Stack spacing={0.5}>
      {children}
      <FormControlLabel
        label="Preview Markdown"
        control={<Checkbox size="small" checked={preview} onChange={e => setPreview(e.target.checked)}
          slotProps={{ input: { 'aria-label': `Preview Markdown for ${field.displayName}` } }} />}
        sx={{ alignSelf: 'flex-start', '& .MuiFormControlLabel-label': { typography: 'body2' } }}
      />
      {preview && <RichTextView blocks={blocks} label={`${field.displayName} preview`} />}
    </Stack>
  );
}

// `label` names an input that has no <label> of its own (a list item).
function ScalarInput({ field, value, onChange, disabled, id, invalid, label, slugSource }: ControlProps & { id: string; invalid: boolean; label?: string }) {
  const common = { id, disabled, error: invalid, fullWidth: true };
  const htmlInput = { 'aria-label': label };
  switch (field.type) {
    case 'text': {
      const generated = slugSource?.value ? slugify(slugSource.value, field.options?.maxLength ?? SCHEMA_LIMITS.textMaxLength) : '';
      const canRegenerate = !disabled && !!slugSource && !!generated && asString(value) !== generated;
      return (
        <WithMarkdownPreview field={field} value={value}>
          <TextField
            {...common}
            type={field.options?.format === 'email' ? 'email' : field.options?.format === 'url' ? 'url' : 'text'}
            slotProps={{
              htmlInput: { ...htmlInput, maxLength: field.options?.maxLength },
              ...(canRegenerate && {
                input: {
                  endAdornment: (
                    <InputAdornment position="end">
                      <IconButton
                        size="small"
                        aria-label={`Generate from ${slugSource.label}`}
                        title={`Generate from ${slugSource.label}`}
                        onClick={() => onChange(generated)}
                      >
                        <AutorenewIcon fontSize="small" />
                      </IconButton>
                    </InputAdornment>
                  ),
                },
              }),
            }}
            value={asString(value)}
            onChange={e => onChange(e.target.value)}
          />
        </WithMarkdownPreview>
      );
    }
    case 'multiline':
      return (
        <WithMarkdownPreview field={field} value={value}>
          <TextField {...common} multiline minRows={4} slotProps={{ htmlInput: { ...htmlInput, maxLength: field.options?.maxLength } }} value={asString(value)} onChange={e => onChange(e.target.value)} />
        </WithMarkdownPreview>
      );
    case 'number':
      return (
        <TextField
          {...common}
          type="number"
          slotProps={{ htmlInput: { ...htmlInput, step: field.options?.integer ? 1 : 'any', min: field.options?.min, max: field.options?.max } }}
          value={typeof value === 'number' ? value : ''}
          onChange={e => onChange(e.target.value === '' ? null : Number(e.target.value))}
        />
      );
    case 'date':
      if (field.options?.includeTime) {
        return (
          <TextField
            {...common}
            type="datetime-local"
            slotProps={{
              htmlInput: {
                ...htmlInput,
                min: isoToLocalInput(field.options.min) || undefined,
                max: isoToLocalInput(field.options.max) || undefined,
              },
            }}
            value={isoToLocalInput(asString(value))}
            onChange={e => onChange(localInputToIso(e.target.value))}
          />
        );
      }
      return (
        <TextField {...common} type="date" slotProps={{ htmlInput: { ...htmlInput, min: field.options?.min, max: field.options?.max } }} value={asString(value)} onChange={e => onChange(e.target.value)} />
      );
    case 'select':
      return (
        <TextField {...common} select value={asString(value)} onChange={e => onChange(e.target.value)}
          slotProps={{ htmlInput, select: { displayEmpty: true, labelId: label ? undefined : `${id}-label` } }}>
          <MenuItem value="">—</MenuItem>
          {field.options.choices.map(c => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
        </TextField>
      );
    case 'boolean':
      return (
        <FormControlLabel
          label={field.displayName}
          disabled={disabled}
          control={<Checkbox id={id} size="small" checked={value === true} onChange={e => onChange(e.target.checked)} />}
          sx={{ '& .MuiFormControlLabel-label': { fontWeight: 500 } }}
        />
      );
    default:
      return null;
  }
}

function MultiSelect({ field, value, onChange, disabled }: ControlProps) {
  if (field.type !== 'select') return null;
  const selected = asArray(value).map(String);
  return (
    <FormGroup row role="group" aria-label={field.displayName} sx={{ columnGap: 2 }}>
      {field.options.choices.map(c => (
        <FormControlLabel
          key={c.value}
          label={c.label}
          disabled={disabled}
          control={
            <Checkbox
              size="small"
              checked={selected.includes(c.value)}
              onChange={e => onChange(e.target.checked ? [...selected, c.value] : selected.filter(v => v !== c.value))}
            />
          }
        />
      ))}
    </FormGroup>
  );
}

// Keys for a list's items (values, groups or blocks) that move with their item when it
// moves, so its controls go with it (a rich text editor reads its value only when it
// mounts). Items added or removed from outside (another tab's save) fall back to keys
// by position, and those items remount.
let nextItemKey = 0;
const newItemKey = () => `k${nextItemKey++}`;

function useItemKeys(count: number): [string[], (keys: string[]) => void] {
  const [keys, setKeys] = useState<string[]>(() => Array.from({ length: count }, newItemKey));
  return [keys.length === count ? keys : Array.from({ length: count }, (_, i) => `i${i}`), setKeys];
}

// A `multiple` field: a list of values (or of groups) with add / remove / reorder.
// Items are dragged by the grip on their left, or moved with the arrows.
function ListControl({ field, path, value, onChange, errors, disabled }: ControlProps) {
  const items = asArray(value);
  const [rowKeys, setKeys] = useItemKeys(items.length);
  const change = (next: unknown[], nextKeys: string[]) => { setKeys(nextKeys); onChange(next); };
  const set = (i: number, v: unknown) => onChange(items.map((x, j) => (j === i ? v : x)));
  const place = (i: number, after: number) => {
    const placed = placeAfter(items, i, after);
    if (placed.index !== i) change(placed.list, placeAfter(rowKeys, i, after).list);
  };
  const drag = useDragReorder(([i], after) => place(i!, after), !disabled);
  const single: FieldDef = { ...field, multiple: false, required: false, helpText: undefined };
  // A list of groups with an Auto ID (shared/autoIds.ts): its items are numbered here
  // as soon as they change, and its items' ID fields read the list around them.
  const idList = field.type === 'group' ? idListOf(field) : null;
  const labelUid = idList && field.type === 'group' ? field.fields.find(c => c.type === 'text' && !c.multiple)?.uid ?? null : null;
  const objects = items.map(asObject);
  useAssignIds(idList, path, items, onChange);

  return (
    <Stack spacing={1} role="group" aria-label={field.displayName}>
      {items.map((item, i) => {
        const itemPath = `${path}.${i}`;
        const itemError = errors[itemPath];
        return (
          <Stack key={rowKeys[i]} direction="row" spacing={1} data-drag-row {...drag.targetProps([i])}
            sx={{ ...dragRowSx(drag.dropSide([i]), drag.isDragged([i]), 5), alignItems: 'flex-start' }}>
            {!disabled && (
              <Box component="span" {...drag.handleProps([i])} aria-hidden title="Drag to move"
                sx={{ display: 'inline-flex', alignSelf: 'center', color: 'text.disabled', cursor: 'grab' }}>
                <DragIndicatorIcon fontSize="small" />
              </Box>
            )}
            <Stack spacing={0.5} sx={{ flex: 1, minWidth: 0 }}>
              {field.type === 'group' ? (
                <IdItemContext.Provider value={idList ? { list: idList, items: objects, index: i, labelUid } : null}>
                  <Box sx={groupBox}>
                    <FormRenderer fields={field.fields} values={asObject(item)} onChange={v => set(i, v)} errors={errors} disabled={disabled} pathPrefix={itemPath} />
                  </Box>
                </IdItemContext.Provider>
              ) : (
                <ScalarInput field={single} path={itemPath} value={item} onChange={v => set(i, v)} errors={errors} disabled={disabled} id={inputId(itemPath)} invalid={!!itemError} label={`${field.displayName} ${i + 1}`} />
              )}
              {itemError && <Typography role="alert" variant="caption" color="error">{itemError}</Typography>}
            </Stack>
            {!disabled && (
              <Stack direction="row">
                <IconButton size="small" aria-label={`Move item ${i + 1} up`} title="Move up" disabled={i === 0} onClick={() => place(i, i - 2)}><ArrowUpwardIcon fontSize="small" /></IconButton>
                <IconButton size="small" aria-label={`Move item ${i + 1} down`} title="Move down" disabled={i === items.length - 1} onClick={() => place(i, i + 1)}><ArrowDownwardIcon fontSize="small" /></IconButton>
                <IconButton size="small" color="error" aria-label={`Remove item ${i + 1}`} title="Remove"
                  onClick={() => change(items.filter((_, j) => j !== i), rowKeys.filter((_, j) => j !== i))}><CloseIcon fontSize="small" /></IconButton>
              </Stack>
            )}
          </Stack>
        );
      })}
      {!disabled && (
        <Box>
          <Button variant="outlined" onClick={() => change([...items, initialItem(field)], [...rowKeys, newItemKey()])}>
            + Add {field.type === 'group' ? field.displayName.toLowerCase() : 'item'}
          </Button>
        </Box>
      )}
      {idList && <IdListFooter path={path} name={field.displayName} list={idList} />}
    </Stack>
  );
}

// A modular blocks field: a list of blocks, each with the fields of its block type.
// Blocks are dragged by their header, or moved with its arrows. A long list is split
// into sections (blockSections: at block types that start one, else fixed-size pages)
// and only the current section's blocks are mounted; the others' values stay in the
// list as they are, so saves and validation still cover every block.
function BlocksControl({ field, path, value, onChange, errors, disabled }: ControlProps) {
  const items = asArray(value).map(asObject);
  const [rowKeys, setKeys] = useItemKeys(items.length);
  const [section, setSection] = useState(0);
  const [pending, startTransition] = useTransition();
  const top = useRef<HTMLDivElement>(null);
  const sections = useMemo(() => (field.type === 'blocks' ? blockSections(field, asArray(value)) : []), [field, value]);
  const paged = sections.length > 1;
  const current = Math.min(section, Math.max(0, sections.length - 1));
  const shown = paged ? sections[current]! : { start: 0, end: items.length };
  const problems = useMemo(() => (paged ? sectionsWithProblems(sections, path, errors) : []), [paged, sections, path, errors]);
  // Mounting a section's controls can take a moment: keep the page responsive meanwhile.
  const go = (n: number, scroll = false) => {
    startTransition(() => setSection(n));
    if (scroll) top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  // After a change, show the section holding the block it touched.
  const follow = (next: EntryValues[], index: number) => {
    if (field.type === 'blocks') go(sectionOf(blockSections(field, next), index));
  };
  const change = (next: EntryValues[], nextKeys: string[]) => { setKeys(nextKeys); onChange(next); };
  const place = (i: number, after: number) => {
    const placed = placeAfter(items, i, after);
    if (placed.index === i) return;
    change(placed.list, placeAfter(rowKeys, i, after).list);
    if (paged) follow(placed.list, placed.index);
  };
  const drag = useDragReorder(([i], after) => place(i!, after), !disabled);
  if (field.type !== 'blocks') return null;
  const set = (i: number, v: EntryValues) => onChange(items.map((x, j) => (j === i ? { ...v, [BLOCK_KEY]: x[BLOCK_KEY] } : x)));
  // New blocks go after the last block shown (the end of the list when not paged); the
  // editor then shows the section holding it, the next part when this one is full.
  const add = (blockUid: string) => {
    const at = paged ? shown.end : items.length;
    const next = [...items.slice(0, at), initialBlock(field, blockUid), ...items.slice(at)];
    change(next, [...rowKeys.slice(0, at), newItemKey(), ...rowKeys.slice(at)]);
    follow(next, at);
  };
  const nav = (compact: boolean) => (
    <BlockSectionsNav label={field.displayName} sections={sections} current={current} problems={problems} pending={pending}
      onGo={n => go(n, compact)} compact={compact} />
  );

  return (
    <Stack ref={top} spacing={1.5} role="group" aria-label={field.displayName} sx={{ scrollMarginTop: 80 }}>
      {paged && nav(false)}
      {items.slice(shown.start, shown.end).map((item, n) => {
        const i = shown.start + n;
        const def = field.blocks.find(b => b.uid === item[BLOCK_KEY]);
        const name = def?.displayName ?? `Unknown block "${String(item[BLOCK_KEY])}"`;
        const itemError = errors[`${path}.${i}`];
        return (
          <Box component="section" key={rowKeys[i]} aria-label={`${name} ${i + 1}`} {...drag.targetProps([i])}
            sx={{ ...dragRowSx(drag.dropSide([i]), drag.isDragged([i]), 7), border: 1, borderColor: 'divider', borderRadius: 1 }}>
            <Stack component="header" direction="row" spacing={1} {...drag.handleProps([i])}
              sx={{ alignItems: 'center', justifyContent: 'space-between', borderBottom: 1, borderColor: 'divider', bgcolor: 'action.hover', px: 1.5, py: 0.5, ...(!disabled && { cursor: 'grab' }) }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0 }}>
                {!disabled && <DragIndicatorIcon fontSize="small" aria-hidden sx={{ color: 'text.disabled' }} />}
                <Typography variant="body2" sx={{ fontWeight: 500 }}>{name}</Typography>
              </Stack>
              {!disabled && (
                <Stack direction="row" sx={{ cursor: 'auto' }}>
                  <IconButton size="small" aria-label={`Move ${name} ${i + 1} up`} title="Move up" disabled={i === 0} onClick={() => place(i, i - 2)}><ArrowUpwardIcon fontSize="small" /></IconButton>
                  <IconButton size="small" aria-label={`Move ${name} ${i + 1} down`} title="Move down" disabled={i === items.length - 1} onClick={() => place(i, i + 1)}><ArrowDownwardIcon fontSize="small" /></IconButton>
                  <IconButton size="small" color="error" aria-label={`Remove ${name} ${i + 1}`} title="Remove"
                    onClick={() => change(items.filter((_, j) => j !== i), rowKeys.filter((_, j) => j !== i))}><CloseIcon fontSize="small" /></IconButton>
                </Stack>
              )}
            </Stack>
            <Box sx={{ p: 2 }}>
              {def
                ? <FormRenderer fields={def.fields} values={item} onChange={v => set(i, v)} errors={errors} disabled={disabled} pathPrefix={`${path}.${i}`} />
                : <Typography variant="body2" color="text.secondary">This block type was removed from the content type. Its values are kept, but remove the block before submitting or publishing.</Typography>}
              {itemError && <Typography role="alert" variant="caption" color="error" component="p" sx={{ mt: 1 }}>{itemError}</Typography>}
            </Box>
          </Box>
        );
      })}
      {paged && nav(true)}
      {!disabled && (
        <Stack spacing={0.5}>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
            {field.blocks.map(b => (
              <Button key={b.uid} variant="outlined" onClick={() => add(b.uid)}>+ {b.displayName}</Button>
            ))}
          </Stack>
          {paged && <Typography variant="caption" color="text.secondary">New blocks are added after the last block shown.</Typography>}
        </Stack>
      )}
    </Stack>
  );
}

const asString = (v: unknown) => (typeof v === 'string' ? v : '');
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asObject = (v: unknown): EntryValues => (v && typeof v === 'object' && !Array.isArray(v) ? (v as EntryValues) : {});
