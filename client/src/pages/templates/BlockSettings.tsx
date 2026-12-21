import type { ReactNode } from 'react';
import {
  NUMBER_FORMAT_MAX, NUMBER_STYLES, NUMBER_STYLE_LABELS, OUTPUT_FORMATS, OUTPUT_FORMAT_LABELS, TEXT_STYLES, TEXT_STYLE_LABELS,
  type FieldDef, type HeadingNumbering, type NumberStyle, type TemplateBlock, type TemplateIssue,
} from '@opencms/shared';
import CloseIcon from '@mui/icons-material/Close';
import Autocomplete from '@mui/material/Autocomplete';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { PlaceAfterField } from '../../components/PlaceAfterField';
import { CheckboxField, ErrorText, Muted } from '../../components/ui';
import type { TemplateVariable, TemplateVariablesCatalog } from '../../utils/templatePaths';

interface Props {
  block: TemplateBlock;
  onChange: (b: TemplateBlock) => void;
  siblings: string[];                              // summaries of the blocks at this level, this one included
  index: number;                                   // this block's place among them
  onPlace: (after: number) => void;                // moves it after the sibling at that index (-1: first)
  issues: TemplateIssue[];
  paths: { values: string[]; lists: string[] };   // available here (see templatePaths.ts)
  variables: TemplateVariablesCatalog;
  itemFields: FieldDef[];                          // subfields of the block's list, for a diagram
  canEdit: boolean;
}

// Optional settings are left out of the template when empty.
const opt = (v: string) => (v === '' ? undefined : v);

// Two columns from the small breakpoint up.
const twoColumns = { display: 'grid', gap: 2, gridTemplateColumns: { sm: '1fr 1fr' } } as const;
const code = { fontFamily: 'monospace' } as const;

export function BlockSettings({ block: b, onChange, siblings, index, onPlace, issues, paths, variables, itemFields, canEdit }: Props) {
  const set = (patch: object) => onChange({ ...b, ...patch } as TemplateBlock);
  const disabled = !canEdit;

  const allValueVars: TemplateVariable[] = [
    ...variables.inScope,
    ...variables.fields,
    ...variables.lists,
  ];
  const uniqueByPath = (items: TemplateVariable[]) => {
    const seen = new Set<string>();
    return items.filter(v => (seen.has(v.path) ? false : (seen.add(v.path), true)));
  };
  const valueOptions = uniqueByPath(allValueVars);
  const listOptions = uniqueByPath(variables.lists);

  const renderVariablePicker = (
    label: string,
    value: string,
    options: TemplateVariable[],
    onPick: (next: string) => void,
    placeholder = 'Choose or type a variable path',
  ) => (
    <Autocomplete<TemplateVariable, false, false, true>
      freeSolo
      autoHighlight
      openOnFocus
      disabled={disabled}
      options={options}
      inputValue={value}
      value={options.find(o => o.path === value) ?? value}
      getOptionLabel={o => (typeof o === 'string' ? o : o.path)}
      filterOptions={(opts, state) => {
        const q = state.inputValue.trim().toLowerCase();
        if (!q) return opts;
        return opts.filter(o =>
          o.path.toLowerCase().includes(q)
          || o.label.toLowerCase().includes(q)
          || o.fieldType.toLowerCase().includes(q));
      }}
      onInputChange={(_, next, reason) => {
        if (reason === 'input' || reason === 'clear') onPick(next.trim());
      }}
      onChange={(_, next) => {
        if (!next) onPick('');
        else onPick(typeof next === 'string' ? next.trim() : next.path);
      }}
      renderOption={(props, option) => {
        const { key, ...rest } = props;
        return (
          <Box component="li" key={key} {...rest} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, width: '100%' }}>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" noWrap sx={{ fontWeight: 500 }}>{option.label}</Typography>
              <Typography component="code" variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace', display: 'block' }}>
                {option.path}
              </Typography>
            </Box>
            <Chip size="small" variant="outlined" label={option.fieldType} sx={{ height: 20, fontSize: '0.68rem', flexShrink: 0 }} />
          </Box>
        );
      }}
      renderInput={params => (
        <TextField {...params} label={label} placeholder={placeholder} />
      )}
    />
  );

  const pathInput = (label: string, mode: 'list' | 'value' = 'list', allowUndefined = true) => 'path' in b && renderVariablePicker(
    label,
    b.path ?? '',
    mode === 'list' ? listOptions : valueOptions,
    next => set({ path: allowUndefined ? (next || undefined) : next }),
    mode === 'list' ? 'Select a list variable' : 'Select a field variable',
  );
  // For the block types that have an emptyText.
  const emptyText = (label = 'When empty, show') => (
    <TextField label={label} value={(b as { emptyText?: string }).emptyText ?? ''} disabled={disabled} onChange={e => set({ emptyText: opt(e.target.value) })} placeholder="(leave out)" />
  );

  let body: ReactNode;
  switch (b.type) {
    case 'heading':
      body = (
        <>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { sm: '8rem 1fr' } }}>
            <TextField select label="Level" value={b.level} disabled={disabled} onChange={e => set({ level: Number(e.target.value) })}>
              {[1, 2, 3, 4].map(l => <MenuItem key={l} value={l}>Heading {l}</MenuItem>)}
            </TextField>
            <TextField label="Text" value={b.text} disabled={disabled} onChange={e => set({ text: e.target.value })} />
          </Box>
          <Stack direction="row" spacing={3} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <CheckboxField label="Numbered (1, 1.1, 1.1.1 …)" checked={!!b.numbered} disabled={disabled}
              onChange={e => set(e.target.checked ? { numbered: true } : { numbered: undefined, numbering: undefined })} />
            <CheckboxField label="Start a new page" checked={!!b.pageBreakBefore} disabled={disabled} onChange={e => set({ pageBreakBefore: e.target.checked || undefined })} />
          </Stack>
          {b.numbered && <NumberingSettings numbering={b.numbering ?? {}} level={b.level} disabled={disabled} onChange={numbering => set({ numbering })} />}
        </>
      );
      break;
    case 'text':
      body = (
        <>
          <TextField label="Text" multiline minRows={4} value={b.text} disabled={disabled} onChange={e => set({ text: e.target.value })} />
          <Box sx={twoColumns}>
            <TextField select label="Style" value={b.style ?? 'body'} disabled={disabled} onChange={e => set({ style: e.target.value === 'body' ? undefined : e.target.value })}>
              {TEXT_STYLES.map(s => <MenuItem key={s} value={s}>{TEXT_STYLE_LABELS[s]}</MenuItem>)}
            </TextField>
            {emptyText()}
          </Box>
        </>
      );
      break;
    case 'richText':
      body = (
        <>
          {pathInput('Rich text or Markdown field', 'value', false)}
          {emptyText()}
        </>
      );
      break;
    case 'image':
      body = (
        <>
          {pathInput('Image field', 'value', false)}
          <Box sx={twoColumns}>
            <TextField label="Width (% of the text width)" type="number" value={b.width ?? 100} disabled={disabled}
              onChange={e => set({ width: e.target.value === '' || Number(e.target.value) === 100 ? undefined : Number(e.target.value) })}
              slotProps={{ htmlInput: { min: 10, max: 100 } }} />
            <TextField label="Caption" value={b.caption ?? ''} disabled={disabled} onChange={e => set({ caption: opt(e.target.value) })} />
          </Box>
          {emptyText('With no image, show')}
          <Muted>A file that isn’t an image shows its title instead.</Muted>
        </>
      );
      break;
    case 'list':
      body = (
        <>
          {pathInput('List field')}
          <Box sx={{ ...twoColumns, alignItems: 'end' }}>
            {emptyText()}
            <CheckboxField label="Numbered list" checked={!!b.ordered} disabled={disabled} onChange={e => set({ ordered: e.target.checked || undefined })} />
          </Box>
        </>
      );
      break;
    case 'table': {
      const fixed = !b.path;
      const setColumns = (columns: typeof b.columns, rows = b.rows) => set({ columns, ...(rows && { rows }) });
      body = (
        <>
          <TextField
            select
            label="Rows"
            value={fixed ? 'fixed' : 'list'}
            disabled={disabled}
            onChange={e => set(e.target.value === 'fixed'
              ? { path: undefined, alias: undefined, rows: [b.columns.map(() => '')] }
              : { rows: undefined, path: paths.lists[0] ?? '', alias: 'row' })}
          >
            <MenuItem value="list">One row per item of a list</MenuItem>
            <MenuItem value="fixed">Fixed rows</MenuItem>
          </TextField>
          {!fixed && (
            <Box sx={twoColumns}>
              {pathInput('List field')}
              <TextField label="Each row is called" value={b.alias ?? 'row'} disabled={disabled} onChange={e => set({ alias: opt(e.target.value.trim()) })} />
            </Box>
          )}
          <Stack spacing={1}>
            <Typography variant="body2" sx={{ fontWeight: 500 }}>Columns</Typography>
            {b.columns.map((c, i) => (
              <Stack key={i} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <TextField sx={{ flex: 1 }} value={c.header} disabled={disabled} placeholder="Header"
                  slotProps={{ htmlInput: { 'aria-label': `Column ${i + 1} header` } }}
                  onChange={e => setColumns(b.columns.map((x, j) => (j === i ? { ...x, header: e.target.value } : x)))} />
                {!fixed && (
                  <TextField sx={{ flex: 1 }} value={c.text} disabled={disabled} placeholder={`{{${b.alias ?? 'row'}.field}}`}
                    slotProps={{ htmlInput: { 'aria-label': `Column ${i + 1} value` } }}
                    onChange={e => setColumns(b.columns.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
                )}
                {canEdit && b.columns.length > 1 && (
                  <IconButton size="small" color="error" aria-label={`Remove column ${i + 1}`} title="Remove column"
                    onClick={() => setColumns(b.columns.filter((_, j) => j !== i), b.rows?.map(r => r.filter((_, j) => j !== i)))}>
                    <CloseIcon fontSize="small" />
                  </IconButton>
                )}
              </Stack>
            ))}
            {canEdit && (
              <Box>
                <Button variant="outlined" onClick={() => setColumns([...b.columns, { header: '', text: '' }], b.rows?.map(r => [...r, '']))}>+ Add column</Button>
              </Box>
            )}
          </Stack>
          {fixed && (
            <Stack spacing={1}>
              <Typography variant="body2" sx={{ fontWeight: 500 }}>Fixed rows</Typography>
              {(b.rows ?? []).map((r, ri) => (
                <Stack key={ri} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                  {b.columns.map((_, ci) => (
                    <TextField key={ci} sx={{ flex: 1 }} value={r[ci] ?? ''} disabled={disabled}
                      slotProps={{ htmlInput: { 'aria-label': `Row ${ri + 1}, column ${ci + 1}` } }}
                      onChange={e => set({ rows: b.rows!.map((x, j) => (j === ri ? b.columns.map((_, k) => (k === ci ? e.target.value : x[k] ?? '')) : x)) })} />
                  ))}
                  {canEdit && (
                    <IconButton size="small" color="error" aria-label={`Remove row ${ri + 1}`} title="Remove row" onClick={() => set({ rows: b.rows!.filter((_, j) => j !== ri) })}>
                      <CloseIcon fontSize="small" />
                    </IconButton>
                  )}
                </Stack>
              ))}
              {canEdit && (
                <Box>
                  <Button variant="outlined" onClick={() => set({ rows: [...(b.rows ?? []), b.columns.map(() => '')] })}>+ Add row</Button>
                </Box>
              )}
            </Stack>
          )}
          <CheckboxField
            label="First column names each row (no header row)"
            checked={!!b.labelColumn}
            disabled={disabled}
            onChange={e => set({ labelColumn: e.target.checked || undefined })}
          />
          <Box sx={twoColumns}>
            {emptyText('With no rows, show')}
            <TextField label="Empty cells show" value={b.emptyCell ?? ''} disabled={disabled} onChange={e => set({ emptyCell: opt(e.target.value) })} placeholder="(nothing)" />
          </Box>
        </>
      );
      break;
    }
    case 'tableField':
      body = (
        <>
          {pathInput('Table field', 'value', false)}
          <Box sx={twoColumns}>
            {emptyText('With no rows, show')}
            <TextField label="Empty cells show" value={b.emptyCell ?? ''} disabled={disabled} onChange={e => set({ emptyCell: opt(e.target.value) })} placeholder="(nothing)" />
          </Box>
          <Muted>Prints the table as the entry has it: its column names, then a row for each row filled in.</Muted>
        </>
      );
      break;
    case 'repeat':
      body = (
        <Box sx={twoColumns}>
          {pathInput('For each item of')}
          <TextField label="Call each item" value={b.alias} disabled={disabled} onChange={e => set({ alias: e.target.value.trim() })} />
          <Typography variant="caption" color="text.secondary" component="p" sx={{ gridColumn: { sm: '1 / -1' } }}>
            Blocks inside use <Box component="code" sx={code}>{`{{${b.alias || 'item'}.field}}`}</Box> for the item’s fields and <Box component="code" sx={code}>{`{{${b.alias || 'item'}.$index}}`}</Box> for its number (1, 2, 3 …).
          </Typography>
        </Box>
      );
      break;
    case 'if': {
      const matchedBlockVar = variables.inScope.find(v => v.path === b.path && v.blockTypes?.length);
      body = (
        <>
          <Box sx={twoColumns}>
            {pathInput('Field', 'value', false)}
            <TextField label="Equals" value={b.equals ?? ''} disabled={disabled} onChange={e => set({ equals: opt(e.target.value) })}
              placeholder="(any value)" helperText="A choice’s stored value, or for item.$block a block type’s uid" />
          </Box>
          {matchedBlockVar?.blockTypes && canEdit && (
            <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
              <Typography variant="caption" color="text.secondary">Block types:</Typography>
              {matchedBlockVar.blockTypes.map(bt => (
                <Chip
                  key={bt.uid}
                  size="small"
                  clickable
                  color={b.equals === bt.uid ? 'primary' : 'default'}
                  variant={b.equals === bt.uid ? 'filled' : 'outlined'}
                  label={`${bt.displayName} (${bt.uid})`}
                  onClick={() => set({ equals: bt.uid })}
                />
              ))}
            </Stack>
          )}
          <CheckboxField label={b.equals === undefined ? 'Show when it is empty instead' : 'Show when it isn’t that value instead'} checked={!!b.not} disabled={disabled} onChange={e => set({ not: e.target.checked || undefined })} />
        </>
      );
      break;
    }
    case 'diagram':
      body = (
        <>
          <Muted>Draws who interacts with whom: a box per party around the system, an arrow from the one who starts each interaction.</Muted>
          {pathInput('Interactions (a list of groups)')}
          <Box sx={twoColumns}>
            {(['from', 'to'] as const).map(key => (
              <TextField key={key} select label={key === 'from' ? 'Field naming who starts it' : 'Field naming the other party'}
                value={b[key]} disabled={disabled} onChange={e => set({ [key]: e.target.value })}>
                {!itemFields.some(f => f.uid === b[key]) && <MenuItem value={b[key]}>{b[key]}</MenuItem>}
                {itemFields.map(f => <MenuItem key={f.uid} value={f.uid}>{f.displayName}</MenuItem>)}
              </TextField>
            ))}
            <TextField label="Text in the system box" value={b.label} disabled={disabled} onChange={e => set({ label: e.target.value })} />
            <TextField label="Caption" value={b.caption ?? ''} disabled={disabled} onChange={e => set({ caption: opt(e.target.value) })} />
          </Box>
          {emptyText('With no interactions, show')}
        </>
      );
      break;
    case 'cover':
      body = <Muted>A title page. Add text blocks inside it (styles Title and Subtitle suit it); a page break follows.</Muted>;
      break;
    case 'toc':
      body = <Muted>Word fills in the page numbers when the document is opened (or via Update Field). The PDF lists the main headings.</Muted>;
      break;
    case 'pageBreak':
      body = null;
      break;
  }

  return (
    <Stack spacing={2}>
      {issues.map((i, n) => <ErrorText key={n}>{i.message}</ErrorText>)}
      {body}
      <Box sx={{ ...twoColumns, alignItems: 'start' }}>
        <TextField select label="Include in" value={b.only ?? ''} disabled={disabled} onChange={e => set({ only: opt(e.target.value) })}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
          <MenuItem value="">Every format</MenuItem>
          {OUTPUT_FORMATS.map(f => <MenuItem key={f} value={f}>{OUTPUT_FORMAT_LABELS[f]} only</MenuItem>)}
        </TextField>
        <PlaceAfterField labels={siblings} index={index} onPlace={onPlace} disabled={disabled} />
      </Box>
      {paths.values.length === 0 && paths.lists.length === 0 && (
        <Muted>This content type has no fields yet.</Muted>
      )}
    </Stack>
  );
}

// A numbered heading's numbering; settings left at their defaults are left out.
function NumberingSettings({ numbering: n, level, disabled, onChange }: {
  numbering: HeadingNumbering;
  level: number;
  disabled: boolean;
  onChange: (n: HeadingNumbering | undefined) => void;
}) {
  const set = (patch: Partial<HeadingNumbering>) => {
    const next = Object.fromEntries(Object.entries({ ...n, ...patch }).filter(([, v]) => v !== undefined && v !== false));
    onChange(Object.keys(next).length ? next : undefined);
  };
  return (
    <>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { sm: '1fr 1fr 1fr' } }}>
        <TextField select label="Count in" value={n.style ?? 'decimal'} disabled={disabled}
          onChange={e => set({ style: e.target.value === 'decimal' ? undefined : e.target.value as NumberStyle })}>
          {NUMBER_STYLES.map(s => <MenuItem key={s} value={s}>{NUMBER_STYLE_LABELS[s]}</MenuItem>)}
        </TextField>
        <TextField label="Number format" value={n.format ?? ''} disabled={disabled} placeholder="#"
          onChange={e => set({ format: opt(e.target.value) })}
          helperText="# is the number: Section #, #., (#)" slotProps={{ htmlInput: { maxLength: NUMBER_FORMAT_MAX } }} />
        <TextField label="Set the number to" value={n.start ?? ''} disabled={disabled} placeholder={level > 1 ? 'e.g. 2.1' : 'e.g. 2'}
          onChange={e => set({ start: opt(e.target.value.trim()) })}
          helperText="The next headings count on from it" />
      </Box>
      <Stack direction="row" spacing={3} useFlexGap sx={{ flexWrap: 'wrap' }}>
        {level > 1 && (
          <CheckboxField label="Only this level’s number (b, not 2.b)" checked={!!n.levelOnly} disabled={disabled}
            onChange={e => set({ levelOnly: e.target.checked })} />
        )}
        <CheckboxField label="Hide the number (headings under it still count from it)" checked={!!n.hidden} disabled={disabled}
          onChange={e => set({ hidden: e.target.checked })} />
      </Stack>
    </>
  );
}
