import { AUTO_ID_LIMITS, FIELD_TYPE_INFO, ID_FIELD_TYPES, RECOUNT_LABELS, RECOUNT_MODES, SHOW_WHEN_OPERATORS, SHOW_WHEN_OPERATOR_LABELS, SHOW_WHEN_SOURCE_TYPES, TABLE_LIMITS, TEMPLATE_LIMITS, TEXT_FORMATS, DEFAULT_PATTERN_MESSAGE, formatId, tableCells, toUid, type BlockDef, type FieldDef, type SchemaIssue, type RecountMode, type ShowWhenCondition, type ShowWhenOperator, type TextFormat } from '@opencms/shared';
import CloseIcon from '@mui/icons-material/Close';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import FormControl from '@mui/material/FormControl';
import FormLabel from '@mui/material/FormLabel';
import IconButton from '@mui/material/IconButton';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import type { PlaceChoice } from '../../utils/schemaTree';
import { CheckboxField, ErrorText, Muted } from '../../components/ui';
import { isoToLocalInput, localInputToIso } from '../../utils/scheduleTime';
import { followsDisplayName, uidFromName } from '../../utils/schemaTree';

interface Props {
  field: FieldDef;
  siblings: FieldDef[];                     // the fields at this level, this one included
  // "Place after": among its siblings, or into a group among them (placeChoices).
  placement: { choices: PlaceChoice[]; current: string; onChoose: (choice: PlaceChoice) => void };
  uidLocked: boolean;                       // saved fields keep their uid
  isTitleField: boolean;
  isBlockType: boolean;                     // a block type of a modular blocks field
  isTopLevel: boolean;                      // only top-level fields can be translatable
  canBeUnique: boolean;                     // a content type's top-level field (text and number ones offer it)
  issues: SchemaIssue[];                    // issues for this field, paths relative to it
  globalFields: { uid: string; title: string }[];
  contentTypes: { uid: string; title: string }[];   // what a reference may link to
  taxonomies?: { uid: string; name: string }[];     // what a taxonomy field may use
  canEdit: boolean;
  onChange: (field: FieldDef) => void;
  // The team's sections, when a blocks field here may use them (a content type's top level).
  librarySections?: BlockDef[] | null;
  // A block type from a reusable block: its name, its latest version and taking that version.
  reusable?: { title: string; latest: number; onUpgrade: () => void } | null;
  // One of a reusable block's fields: changed in the reusable block, not here.
  inReusableBlock?: boolean;
}

const num = (v: string) => (v === '' ? undefined : Number(v));
const str = (v: number | string | undefined) => (v === undefined ? '' : String(v));

// Sets one option, dropping undefined keys (and an empty options object for types whose options are optional).
function withOption<F extends FieldDef>(f: F, key: string, value: unknown): F {
  const options = { ...((f as { options?: object }).options ?? {}), [key]: value } as Record<string, unknown>;
  Object.keys(options).forEach(k => options[k] === undefined && delete options[k]);
  if (Object.keys(options).length === 0 && f.type !== 'select') {
    const rest = { ...f } as Record<string, unknown>;
    delete rest.options;
    return rest as F;
  }
  return { ...f, options } as F;
}

const FORMAT_LABELS: Record<TextFormat, string> = { email: 'Email', url: 'URL', slug: 'Slug', regex: 'Regex' };

// A pattern and its message belong to Regex; slugSource belongs to Slug.
function withFormat<F extends FieldDef>(f: F, format: TextFormat | undefined): F {
  let out = withOption(f, 'format', format);
  if (format !== 'regex') out = withOption(withOption(out, 'pattern', undefined), 'patternMessage', undefined);
  if (format !== 'slug') out = withOption(out, 'slugSource', undefined);
  return out;
}

function withDefaultValue<F extends FieldDef>(f: F, value: unknown): F {
  const next = { ...f } as Record<string, unknown>;
  if (value === undefined || value === '') delete next.defaultValue;
  else next.defaultValue = value;
  return next as F;
}

export function FieldSettings({ field, siblings, placement, uidLocked, isTitleField, isBlockType, isTopLevel, canBeUnique, issues, globalFields, contentTypes, taxonomies = [], canEdit, onChange, librarySections, reusable, inReusableBlock }: Props) {
  const disabled = !canEdit;
  const issueFor = (...keys: (string | number)[]) =>
    issues.find(i => keys.every((k, n) => i.path[n] === k))?.message;
  const set = (patch: Partial<FieldDef>) => onChange({ ...field, ...patch } as FieldDef);

  function rename(displayName: string) {
    if (uidLocked || !followsDisplayName(field, siblings)) return set({ displayName });
    const renamed = { ...field, displayName };
    set({ displayName, uid: uidFromName(renamed, siblings.map(s => (s === field ? renamed : s))) });
  }

  const isIdField = ID_FIELD_TYPES.includes(field.type);
  // The ID fields hold one value that the list works out; they are never required.
  const requiredAllowed = !isIdField && field.type !== 'boolean' && (field.multiple || (field.type !== 'group' && field.type !== 'global_field'));

  return (
    <Stack spacing={2}>
      {inReusableBlock && <Muted>This field belongs to a reusable block: change it there, in the content model’s Reusable blocks.</Muted>}
      {reusable && field.type === 'group' && (
        <Stack spacing={1} sx={{ alignItems: 'flex-start' }}>
          <Muted>
            From the reusable block “{reusable.title}”, version {(field as BlockDef).source!.version}. Its fields change in the reusable block;
            its name, uid and help text here are this content type’s.
          </Muted>
          {reusable.latest > (field as BlockDef).source!.version && (
            <Button variant="outlined" disabled={disabled} onClick={reusable.onUpgrade}>Use version {reusable.latest}</Button>
          )}
        </Stack>
      )}
      <ErrorText>{issueFor('source')}</ErrorText>
      <Muted>
        {isBlockType
          ? `Block type: editors add blocks of this type to the list.${reusable ? '' : ' Add its fields from the field list.'}`
          : `${FIELD_TYPE_INFO[field.type].label}: ${FIELD_TYPE_INFO[field.type].description}`}
      </Muted>

      <TextField label="Display name" value={field.displayName} disabled={disabled} onChange={e => rename(e.target.value)} />
      <ErrorText>{issueFor('displayName')}</ErrorText>

      <TextField label="UID" value={field.uid} disabled={disabled || uidLocked} onChange={e => set({ uid: e.target.value })} />
      <ErrorText>{issueFor('uid')}</ErrorText>
      {uidLocked && <Muted>Saved fields keep their uid (entries and API clients use it). Delete and re-add the field to change it.</Muted>}

      <TextField label="Help text" value={field.helpText ?? ''} disabled={disabled} onChange={e => set({ helpText: e.target.value || undefined })} />

      <PlaceAfter {...placement} disabled={disabled} />

      {isBlockType && (
        <Stack spacing={0.5}>
          <CheckboxField
            label="Start new section"
            checked={(field as BlockDef).startsSection === true}
            disabled={disabled}
            onChange={e => {
              const next = { ...field } as BlockDef;
              if (e.target.checked) next.startsSection = true;
              else delete next.startsSection;
              onChange(next as FieldDef);
            }}
          />
          <Muted>Each block of this type starts a new section in the entry editor, which shows one section at a time so long lists stay quick to edit.</Muted>
        </Stack>
      )}

      {!isBlockType && <Stack direction="row" spacing={3} useFlexGap sx={{ flexWrap: 'wrap' }}>
        <CheckboxField
          label={field.type === 'blocks' ? 'Required (at least one block)' : 'Required'}
          checked={!!field.required}
          disabled={disabled || (!requiredAllowed && !field.required)}
          onChange={e => set({ required: e.target.checked || undefined })}
        />
        {field.type !== 'boolean' && field.type !== 'blocks' && field.type !== 'rich_text' && field.type !== 'table' && !isIdField && (
          <CheckboxField
            label={field.type === 'group' || field.type === 'global_field' ? 'Multiple items' : 'Multiple values'}
            checked={!!field.multiple}
            disabled={disabled || isTitleField}
            onChange={e => {
              let next: FieldDef = { ...field, multiple: e.target.checked || undefined };
              if (e.target.checked) {
                next = withDefaultValue(next, undefined);
                if (next.type === 'text' && next.options?.slugSource) next = withOption(next, 'slugSource', undefined);
              }
              onChange(next);
            }}
          />
        )}
      </Stack>}
      {isTopLevel && (
        <CheckboxField
          label="Translatable (can differ per language)"
          checked={!!field.localized}
          disabled={disabled}
          onChange={e => set({ localized: e.target.checked || undefined })}
        />
      )}
      {(field.type === 'text' || field.type === 'number') && (canBeUnique || field.unique) && (
        <Stack spacing={0.5}>
          <CheckboxField
            label="Unique (no two entries may share a value)"
            checked={!!field.unique}
            disabled={disabled}
            onChange={e => {
              let next: FieldDef = { ...field, unique: e.target.checked || undefined };
              if (e.target.checked) next = withDefaultValue(next, undefined);
              onChange(next);
            }}
          />
          <Muted>
            {field.type === 'text'
              ? 'Like a product code or a slug. Case and spaces around the value don’t count; empty values and entries in the Trash don’t either.'
              : 'Like an item number. Empty values and entries in the Trash don’t count.'}
          </Muted>
        </Stack>
      )}
      <ErrorText>{issueFor('required') ?? issueFor('multiple') ?? issueFor('type') ?? issueFor('localized') ?? issueFor('unique')}</ErrorText>
      {isTitleField && <Muted>This is the title field: it must stay a required, single-value text field.</Muted>}

      {(field.type === 'group' || field.type === 'global_field') && !isBlockType && <PrintAsTable field={field} disabled={disabled} onChange={onChange} />}

      {field.type === 'blocks' && (librarySections || field.library) && (
        <Stack spacing={0.75}>
          <CheckboxField
            label="Pages from the team’s sections (a flexible document)"
            checked={!!field.library}
            disabled={disabled || !librarySections}
            // Turned off, the sections stay as this field's own block types, to edit here.
            onChange={e => onChange({ ...field, library: e.target.checked || undefined, ...(e.target.checked && { blocks: librarySections ?? [] }) })}
          />
          <Muted>
            {field.library
              ? 'Writers add pages as they write, each one of the team’s sections, and each starts on a new page when exported. The sections are managed on the team’s page and stay up to date here.'
              : 'Instead of block types of its own, writers pick from the sections the team manages for all its projects. Each block becomes a page of the document.'}
          </Muted>
          <ErrorText>{issueFor('library')}</ErrorText>
        </Stack>
      )}

      {!isBlockType && <TypeOptions field={field} siblings={siblings} disabled={disabled} onChange={onChange} issueFor={issueFor} globalFields={globalFields} contentTypes={contentTypes} taxonomies={taxonomies} isTitleField={isTitleField} />}

      {!isBlockType && !isTitleField && (
        <ShowWhenSettings field={field} siblings={siblings} disabled={disabled} onChange={onChange} issue={issueFor('showWhen')} />
      )}
    </Stack>
  );
}

function ShowWhenSettings({ field, siblings, disabled, onChange, issue }: {
  field: FieldDef;
  siblings: FieldDef[];
  disabled: boolean;
  onChange: (f: FieldDef) => void;
  issue?: string;
}) {
  const sources = siblings.filter(s => s.uid !== field.uid && !s.multiple && SHOW_WHEN_SOURCE_TYPES.includes(s.type));
  const cond = field.showWhen;
  if (sources.length === 0 && !cond) return null;

  const setCond = (next: ShowWhenCondition | undefined) => {
    const updated = { ...field } as Record<string, unknown>;
    if (!next) delete updated.showWhen;
    else updated.showWhen = next;
    onChange(updated as unknown as FieldDef);
  };

  const target = cond ? sources.find(s => s.uid === cond.field) : undefined;
  const needsValue = cond && cond.operator !== 'is_set' && cond.operator !== 'is_empty';

  return (
    <Stack spacing={1.25} sx={{ pt: 1.5, borderTop: 1, borderColor: 'divider' }}>
      <CheckboxField
        label="Conditionally show this field"
        checked={!!cond}
        disabled={disabled}
        onChange={e => {
          if (e.target.checked && sources[0]) {
            setCond({ field: sources[0].uid, operator: 'is_set' });
          } else {
            setCond(undefined);
          }
        }}
      />
      {cond && (
        <Stack spacing={1.25}>
          <TextField
            select
            label="Show when field"
            value={cond.field}
            disabled={disabled}
            onChange={e => setCond({ ...cond, field: e.target.value })}
          >
            {sources.map(s => <MenuItem key={s.uid} value={s.uid}>{s.displayName} ({s.uid})</MenuItem>)}
          </TextField>
          <TextField
            select
            label="Condition"
            value={cond.operator}
            disabled={disabled}
            onChange={e => {
              const op = e.target.value as ShowWhenOperator;
              if (op === 'is_set' || op === 'is_empty') setCond({ field: cond.field, operator: op });
              else setCond({ field: cond.field, operator: op, value: cond.value ?? '' });
            }}
          >
            {SHOW_WHEN_OPERATORS.map(op => <MenuItem key={op} value={op}>{SHOW_WHEN_OPERATOR_LABELS[op]}</MenuItem>)}
          </TextField>
          {needsValue && (
            target?.type === 'select' ? (
              <TextField
                select
                label="Value"
                value={String(cond.value ?? '')}
                disabled={disabled}
                onChange={e => setCond({ ...cond, value: e.target.value })}
              >
                {target.options.choices.map(c => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
              </TextField>
            ) : target?.type === 'boolean' ? (
              <TextField
                select
                label="Value"
                value={String(cond.value ?? 'true')}
                disabled={disabled}
                onChange={e => setCond({ ...cond, value: e.target.value === 'true' })}
              >
                <MenuItem value="true">Checked (true)</MenuItem>
                <MenuItem value="false">Unchecked (false)</MenuItem>
              </TextField>
            ) : target?.type === 'number' ? (
              <TextField
                label="Value"
                type="number"
                value={cond.value === undefined ? '' : String(cond.value)}
                disabled={disabled}
                onChange={e => setCond({ ...cond, value: e.target.value === '' ? undefined : Number(e.target.value) })}
              />
            ) : (
              <TextField
                label="Value"
                value={String(cond.value ?? '')}
                disabled={disabled}
                onChange={e => setCond({ ...cond, value: e.target.value })}
              />
            )
          )}
          <ErrorText>{issue}</ErrorText>
        </Stack>
      )}
    </Stack>
  );
}

// Moves the field after one of its siblings, or into a group among them (indented).
function PlaceAfter({ choices, current, onChoose, disabled }: Props['placement'] & { disabled: boolean }) {
  if (choices.length < 2) return null;
  return (
    <TextField select label="Place after" value={current} disabled={disabled}
      onChange={e => onChoose(choices.find(c => c.value === e.target.value)!)}
      helperText={disabled ? undefined : 'Or drag it in the list, also into a group.'}>
      {choices.map(c => <MenuItem key={c.value} value={c.value} sx={c.inside ? { pl: 4 } : undefined}>{c.label}</MenuItem>)}
    </TextField>
  );
}

// How generated Word and PDF documents show a group: as a table, or (by default) as
// headings and values. The entry form is the same either way.
function PrintAsTable({ field, disabled, onChange }: { field: Extract<FieldDef, { type: 'group' | 'global_field' }>; disabled: boolean; onChange: (f: FieldDef) => void }) {
  const on = field.printAs === 'table';
  const left: FieldDef[] = [];
  const cells = field.type === 'group' ? tableCells(field.fields, left) : null;
  const max = field.multiple ? TEMPLATE_LIMITS.maxColumns : TEMPLATE_LIMITS.maxRows;
  return (
    <Stack spacing={0.75}>
      <CheckboxField
        label="Show as a table in Word and PDF documents"
        checked={on}
        disabled={disabled}
        onChange={e => onChange({ ...field, printAs: e.target.checked ? 'table' : undefined })}
      />
      <Muted>
        {field.multiple
          ? 'The generated document shows a row for each item and a column for each field.'
          : 'The generated document shows its fields’ names and values side by side.'}
        {' '}People still fill it in as a form. Templates of your own decide for themselves.
      </Muted>
      {on && cells && left.length > 0 && (
        <Muted>Not in the table, since they don’t fit in a cell: {left.map(f => f.displayName).join(', ')}.</Muted>
      )}
      {on && cells && cells.length > max && <Muted>Only the first {max} fields fit in the table.</Muted>}
      {on && cells?.length === 0 && <Muted>None of its fields fit in a table cell, so it prints as before.</Muted>}
    </Stack>
  );
}

// Whether a text field holds Markdown: people preview it in the form, documents print it
// formatted. Not with a format, and never on a title (the schema refuses both; the box says why).
function MarkdownOption({ field, disabled, onChange, issue, isTitleField }: {
  field: Extract<FieldDef, { type: 'text' | 'multiline' }>;
  disabled: boolean;
  onChange: (f: FieldDef) => void;
  issue?: string;
  isTitleField: boolean;
}) {
  const on = !!field.options?.markdown;
  const format = field.type === 'text' && !!field.options?.format;
  return (
    <Stack spacing={0.5}>
      <CheckboxField label="Markdown" checked={on} disabled={disabled || (!on && (format || isTitleField))}
        onChange={e => onChange(withOption(field, 'markdown', e.target.checked || undefined))} />
      <Muted>
        {isTitleField && !on ? 'Titles are plain text.'
          : format && !on ? 'Text with a format can’t hold Markdown.'
          : field.type === 'text'
            ? 'People can format it with Markdown on one line (**bold**, *italics*, `code`, [links](https://…)) and preview it. Documents print it formatted; websites get the Markdown.'
            : 'People can format it with Markdown (**bold**, *italics*, # headings, - lists, [links](https://…)) and preview it. Documents print it formatted; websites get the Markdown.'}
      </Muted>
      <ErrorText>{issue}</ErrorText>
    </Stack>
  );
}

function TypeOptions({ field, siblings, disabled, onChange, issueFor, globalFields, contentTypes, taxonomies, isTitleField }: {
  field: FieldDef;
  siblings: FieldDef[];
  disabled: boolean;
  onChange: (f: FieldDef) => void;
  issueFor: (...keys: (string | number)[]) => string | undefined;
  globalFields: { uid: string; title: string }[];
  contentTypes: { uid: string; title: string }[];
  taxonomies: { uid: string; name: string }[];
  isTitleField: boolean;
}) {
  switch (field.type) {
    case 'text': {
      const slugSources = siblings.filter(s => s.uid !== field.uid && s.type === 'text' && !s.multiple);
      return (
        <Stack spacing={1.5}>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1.5 }}>
            <TextField label="Minimum length" type="number" value={str(field.options?.minLength)} disabled={disabled} onChange={e => onChange(withOption(field, 'minLength', num(e.target.value)))}
              slotProps={{ htmlInput: { min: 0 } }} />
            <TextField label="Maximum length" type="number" value={str(field.options?.maxLength)} disabled={disabled} onChange={e => onChange(withOption(field, 'maxLength', num(e.target.value)))}
              slotProps={{ htmlInput: { min: 1 } }} />
          </Box>
          <ErrorText>{issueFor('options', 'minLength') ?? issueFor('options', 'maxLength')}</ErrorText>
          <TextField select label="Format" value={field.options?.format ?? ''} disabled={disabled} onChange={e => onChange(withFormat(field, (e.target.value || undefined) as TextFormat | undefined))}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">Any text</MenuItem>
            {TEXT_FORMATS.map(f => <MenuItem key={f} value={f}>{FORMAT_LABELS[f]}</MenuItem>)}
          </TextField>
          {field.options?.format === 'slug' && !field.multiple && (
            <TextField select label="Generate from field" value={field.options.slugSource ?? ''} disabled={disabled}
              onChange={e => onChange(withOption(field, 'slugSource', e.target.value || undefined))}
              error={!!issueFor('options', 'slugSource')}
              helperText={issueFor('options', 'slugSource') ?? 'Auto-generates the slug as writers type in this field until edited by hand.'}
              slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
              <MenuItem value="">None (typed by hand)</MenuItem>
              {slugSources.map(s => <MenuItem key={s.uid} value={s.uid}>{s.displayName}</MenuItem>)}
            </TextField>
          )}
          {field.options?.format === 'regex' && <>
            <TextField label="Pattern" value={field.options.pattern ?? ''} disabled={disabled} onChange={e => onChange(withOption(field, 'pattern', e.target.value))}
              error={!!issueFor('options', 'pattern')} helperText={issueFor('options', 'pattern') ?? 'RE2 syntax, matched against the whole value. No backreferences or lookaround.'}
              placeholder="[A-Z]{3}-\d{4}" slotProps={{ htmlInput: { spellCheck: false, style: { fontFamily: 'monospace' } } }} />
            <TextField label="Message when it doesn't match" value={field.options.patternMessage ?? ''} disabled={disabled} onChange={e => onChange(withOption(field, 'patternMessage', e.target.value || undefined))}
              error={!!issueFor('options', 'patternMessage')} helperText={issueFor('options', 'patternMessage')} placeholder={DEFAULT_PATTERN_MESSAGE} />
          </>}
          {!field.multiple && !field.unique && (
            <TextField label="Default value" value={field.defaultValue ?? ''} disabled={disabled}
              onChange={e => onChange(withDefaultValue(field, e.target.value || undefined))}
              error={!!issueFor('defaultValue')} helperText={issueFor('defaultValue') ?? 'Pre-filled on new entries when left blank.'} />
          )}
          <MarkdownOption field={field} disabled={disabled} onChange={onChange} issue={issueFor('options', 'markdown')} isTitleField={isTitleField} />
        </Stack>
      );
    }
    case 'multiline':
      return (
        <Stack spacing={1.5}>
          <TextField label="Maximum length" type="number" value={str(field.options?.maxLength)} disabled={disabled} onChange={e => onChange(withOption(field, 'maxLength', num(e.target.value)))}
            slotProps={{ htmlInput: { min: 1 } }} />
          {!field.multiple && (
            <TextField label="Default value" multiline minRows={2} value={field.defaultValue ?? ''} disabled={disabled}
              onChange={e => onChange(withDefaultValue(field, e.target.value || undefined))}
              error={!!issueFor('defaultValue')} helperText={issueFor('defaultValue') ?? 'Pre-filled on new entries when left blank.'} />
          )}
          <MarkdownOption field={field} disabled={disabled} onChange={onChange} issue={issueFor('options', 'markdown')} isTitleField={isTitleField} />
        </Stack>
      );
    case 'number':
      return (
        <Stack spacing={1.5}>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1.5 }}>
            <TextField label="Minimum" type="number" value={str(field.options?.min)} disabled={disabled} onChange={e => onChange(withOption(field, 'min', num(e.target.value)))} />
            <TextField label="Maximum" type="number" value={str(field.options?.max)} disabled={disabled} onChange={e => onChange(withOption(field, 'max', num(e.target.value)))} />
          </Box>
          <ErrorText>{issueFor('options', 'min')}</ErrorText>
          <CheckboxField label="Whole numbers only" checked={!!field.options?.integer} disabled={disabled} onChange={e => onChange(withOption(field, 'integer', e.target.checked || undefined))} />
          {!field.multiple && !field.unique && (
            <TextField label="Default value" type="number" value={str(field.defaultValue)} disabled={disabled}
              onChange={e => onChange(withDefaultValue(field, num(e.target.value)))}
              error={!!issueFor('defaultValue')} helperText={issueFor('defaultValue')} />
          )}
        </Stack>
      );
    case 'boolean':
      return (
        <CheckboxField
          label="Checked by default on new entries"
          checked={field.defaultValue === true}
          disabled={disabled}
          onChange={e => onChange(withDefaultValue(field, e.target.checked ? true : undefined))}
        />
      );
    case 'date': {
      const includeTime = !!field.options?.includeTime;
      const inputType = includeTime ? 'datetime-local' : 'date';
      const toInput = (v?: string) => (includeTime ? isoToLocalInput(v) : (v ?? ''));
      const fromInput = (v: string) => (includeTime ? (localInputToIso(v) || undefined) : (v || undefined));
      return (
        <Stack spacing={1.5}>
          <CheckboxField
            label="Include time (ISO-8601 UTC)"
            checked={includeTime}
            disabled={disabled}
            onChange={e => {
              const on = e.target.checked;
              // Clear date-only / date-time bounds & default when switching format.
              let next: FieldDef = withOption(field, 'includeTime', on || undefined);
              next = withOption(withOption(next, 'min', undefined), 'max', undefined);
              next = withDefaultValue(next, undefined);
              onChange(next);
            }}
          />
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1.5 }}>
            <TextField label="Earliest" type={inputType} value={toInput(field.options?.min)} disabled={disabled} onChange={e => onChange(withOption(field, 'min', fromInput(e.target.value)))}
              slotProps={{ inputLabel: { shrink: true } }} />
            <TextField label="Latest" type={inputType} value={toInput(field.options?.max)} disabled={disabled} onChange={e => onChange(withOption(field, 'max', fromInput(e.target.value)))}
              slotProps={{ inputLabel: { shrink: true } }} />
          </Box>
          <ErrorText>{issueFor('options', 'min') ?? issueFor('options', 'max')}</ErrorText>
          {!field.multiple && (
            <TextField label="Default value" type={inputType} value={toInput(field.defaultValue)} disabled={disabled}
              onChange={e => onChange(withDefaultValue(field, fromInput(e.target.value)))}
              error={!!issueFor('defaultValue')} helperText={issueFor('defaultValue')}
              slotProps={{ inputLabel: { shrink: true } }} />
          )}
        </Stack>
      );
    }
    case 'auto_id':
      return <AutoIdOptions field={field} disabled={disabled} onChange={onChange} issueFor={issueFor} />;
    case 'parent_id':
      return <Muted>Editors pick the ID of another item of the same list that this item belongs under. The IDs come from the list’s Auto ID field.</Muted>;
    case 'child_ids':
      return <Muted>Filled in automatically with the IDs of the items whose parent this item is, in list order. Nobody types it.</Muted>;
    case 'select':
      return (
        <Stack spacing={1.5}>
          <ChoicesEditor field={field} disabled={disabled} onChange={onChange} issueFor={issueFor} />
          {!field.multiple && (
            <TextField select label="Default value" value={field.defaultValue ?? ''} disabled={disabled}
              onChange={e => onChange(withDefaultValue(field, e.target.value || undefined))}
              error={!!issueFor('defaultValue')} helperText={issueFor('defaultValue')}
              slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
              <MenuItem value="">None</MenuItem>
              {field.options.choices.map(c => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
            </TextField>
          )}
        </Stack>
      );
    case 'taxonomy':
      return (
        <Stack spacing={1.5}>
          <TextField select label="Taxonomy" value={field.taxonomy} disabled={disabled} onChange={e => onChange({ ...field, taxonomy: e.target.value })}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">Choose…</MenuItem>
            {taxonomies.map(t => <MenuItem key={t.uid} value={t.uid}>{t.name}</MenuItem>)}
          </TextField>
          {taxonomies.length === 0 && <Muted>This project has no taxonomies yet. Create one under Content model → Taxonomies.</Muted>}
          <ErrorText>{field.taxonomy ? issueFor('taxonomy') : 'Choose a taxonomy'}</ErrorText>
          {field.multiple && (
            <>
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1.5 }}>
                <TextField label="Minimum terms" type="number" value={str(field.options?.minItems)} disabled={disabled}
                  onChange={e => onChange(withOption(field, 'minItems', num(e.target.value)))}
                  slotProps={{ htmlInput: { min: 1 } }} />
                <TextField label="Maximum terms" type="number" value={str(field.options?.maxItems)} disabled={disabled}
                  onChange={e => onChange(withOption(field, 'maxItems', num(e.target.value)))}
                  slotProps={{ htmlInput: { min: 1 } }} />
              </Box>
              <ErrorText>{issueFor('options', 'minItems') ?? issueFor('options', 'maxItems')}</ErrorText>
            </>
          )}
        </Stack>
      );
    case 'reference': {
      // Saved links to a content type that's gone still show, so they can be unticked.
      const options = [...contentTypes, ...field.refTo.filter(uid => !contentTypes.some(ct => ct.uid === uid)).map(uid => ({ uid, title: uid }))];
      const toggle = (uid: string, on: boolean) =>
        onChange({ ...field, refTo: on ? [...field.refTo, uid] : field.refTo.filter(u => u !== uid) });
      return (
        <FormControl component="fieldset">
          <FormLabel component="legend" sx={{ typography: 'body2', fontWeight: 500, mb: 0.5 }}>Links to entries of</FormLabel>
          {options.map(ct => (
            <CheckboxField key={ct.uid} label={ct.title} checked={field.refTo.includes(ct.uid)} disabled={disabled} onChange={e => toggle(ct.uid, e.target.checked)} />
          ))}
          <ErrorText>{issueFor('refTo')}</ErrorText>
        </FormControl>
      );
    }
    case 'asset':
      return (
        <CheckboxField
          label="Images only"
          checked={field.options?.kind === 'image'}
          disabled={disabled}
          onChange={e => onChange(withOption(field, 'kind', e.target.checked ? 'image' : undefined))}
        />
      );
    case 'table':
      return <TableOptions field={field} disabled={disabled} onChange={onChange} issueFor={issueFor} />;
    case 'rich_text':
      return <Muted>Editors can use headings, bulleted and numbered lists, quotes, links, bold, italic and underline.</Muted>;
    case 'group':
      return <Muted>Add fields inside this group from the field list.</Muted>;
    case 'blocks':
      return (
        <>
          <Muted>Editors build a list from these block types. Add block types and their fields from the field list.</Muted>
          <ErrorText>{issueFor('blocks')}</ErrorText>
        </>
      );
    case 'global_field':
      return (
        <Stack spacing={0.5}>
          <TextField select label="Global field" value={field.globalFieldUid} disabled={disabled} onChange={e => onChange({ ...field, globalFieldUid: e.target.value })}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">Choose…</MenuItem>
            {globalFields.map(g => <MenuItem key={g.uid} value={g.uid}>{g.title}</MenuItem>)}
          </TextField>
          {globalFields.length === 0 && <Muted>This project has no global fields yet.</Muted>}
          <ErrorText>{field.globalFieldUid ? issueFor('globalFieldUid') : 'Choose a global field'}</ErrorText>
        </Stack>
      );
    default:
      return null;
  }
}

function TableOptions({ field, disabled, onChange, issueFor }: {
  field: Extract<FieldDef, { type: 'table' }>;
  disabled: boolean;
  onChange: (f: FieldDef) => void;
  issueFor: (...keys: (string | number)[]) => string | undefined;
}) {
  const columns = field.options?.columns;
  const setColumns = (next: string[] | undefined) => onChange(withOption(field, 'columns', next));

  return (
    <Stack spacing={1.5}>
      <TextField label="Maximum rows" type="number" value={str(field.options?.maxRows)} placeholder={String(TABLE_LIMITS.maxRows)} disabled={disabled}
        onChange={e => onChange(withOption(field, 'maxRows', num(e.target.value)))}
        slotProps={{ htmlInput: { min: 1, max: TABLE_LIMITS.maxRows }, inputLabel: { shrink: true } }} />
      <ErrorText>{issueFor('options', 'maxRows')}</ErrorText>
      <CheckboxField
        label="Fixed columns (editors only add rows)"
        checked={!!columns}
        disabled={disabled}
        onChange={e => setColumns(e.target.checked ? ['Column 1'] : undefined)}
      />
      {columns ? (
        <Stack spacing={1}>
          {columns.map((c, i) => (
            <Stack key={i} spacing={0.5}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <TextField value={c} disabled={disabled} sx={{ flex: 1 }}
                  onChange={e => setColumns(columns.map((x, j) => (j === i ? e.target.value : x)))}
                  slotProps={{ htmlInput: { 'aria-label': `Column ${i + 1}` } }} />
                {!disabled && columns.length > 1 && (
                  <IconButton size="small" color="error" aria-label={`Remove column ${i + 1}`} title="Remove" onClick={() => setColumns(columns.filter((_, j) => j !== i))}>
                    <CloseIcon fontSize="small" />
                  </IconButton>
                )}
              </Stack>
              <ErrorText>{issueFor('options', 'columns', i)}</ErrorText>
            </Stack>
          ))}
          <ErrorText>{issueFor('options', 'columns')}</ErrorText>
          {!disabled && columns.length < TABLE_LIMITS.maxColumns && (
            <Box><Button variant="outlined" onClick={() => setColumns([...columns, `Column ${columns.length + 1}`])}>+ Add column</Button></Box>
          )}
        </Stack>
      ) : (
        <Muted>Editors add, name and remove columns in each entry, up to {TABLE_LIMITS.maxColumns}. They can also import a spreadsheet or paste cells copied from one.</Muted>
      )}
    </Stack>
  );
}

// An Auto ID field's settings (shared/autoIds.ts): how the list's IDs are written and
// what happens to the numbering when an item is removed.
function AutoIdOptions({ field, disabled, onChange, issueFor }: {
  field: Extract<FieldDef, { type: 'auto_id' }>;
  disabled: boolean;
  onChange: (f: FieldDef) => void;
  issueFor: (...keys: (string | number)[]) => string | undefined;
}) {
  const o = field.options ?? {};
  const prefix = o.prefix ?? '';
  const digits = o.digits ?? 1;
  const start = o.start ?? 1;
  return (
    <Stack spacing={1.5}>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1.5 }}>
        <TextField label="Prefix" value={prefix} disabled={disabled} onChange={e => onChange(withOption(field, 'prefix', e.target.value))}
          error={!!issueFor('options', 'prefix')} helperText={issueFor('options', 'prefix') ?? 'Letters, digits, spaces and - _ . / :'}
          slotProps={{ htmlInput: { maxLength: AUTO_ID_LIMITS.maxPrefixLength, spellCheck: false, style: { fontFamily: 'monospace' } } }} />
        <TextField label="Digits" type="number" value={str(digits)} disabled={disabled} onChange={e => onChange(withOption(field, 'digits', num(e.target.value)))}
          error={!!issueFor('options', 'digits')} helperText={issueFor('options', 'digits') ?? 'How many digits each number is padded to'}
          slotProps={{ htmlInput: { min: 1, max: AUTO_ID_LIMITS.maxDigits } }} />
      </Box>
      <TextField label="Start at" type="number" value={str(start)} disabled={disabled} onChange={e => onChange(withOption(field, 'start', num(e.target.value) ?? 0))}
        helperText="The first item’s number; every entry numbers its items from it"
        slotProps={{ htmlInput: { min: 0 } }} />
      <TextField select label="When an item is removed" value={o.recount ?? 'manual'} disabled={disabled}
        onChange={e => onChange(withOption(field, 'recount', e.target.value as RecountMode))}>
        {RECOUNT_MODES.map(m => <MenuItem key={m} value={m}>{RECOUNT_LABELS[m]}</MenuItem>)}
      </TextField>
      <Muted>Each item of the list is numbered automatically — IDs look like {formatId({ prefix, digits }, start)}.</Muted>
    </Stack>
  );
}

function ChoicesEditor({ field, disabled, onChange, issueFor }: {
  field: Extract<FieldDef, { type: 'select' }>;
  disabled: boolean;
  onChange: (f: FieldDef) => void;
  issueFor: (...keys: (string | number)[]) => string | undefined;
}) {
  const choices = field.options.choices;
  const setChoices = (next: typeof choices) => onChange({ ...field, options: { ...field.options, choices: next } });

  return (
    <Stack spacing={1}>
      <Typography variant="body2" sx={{ fontWeight: 500 }}>Choices</Typography>
      {choices.map((c, i) => (
        <Stack key={i} spacing={0.5}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <TextField
              placeholder="Label"
              sx={{ flex: 1 }}
              slotProps={{ htmlInput: { 'aria-label': `Choice ${i + 1} label` } }}
              value={c.label}
              disabled={disabled}
              onChange={e => {
                const label = e.target.value;
                // The stored value follows the label until edited separately.
                const value = c.value === toUid(c.label) || c.value === '' ? toUid(label) : c.value;
                setChoices(choices.map((x, j) => (j === i ? { label, value } : x)));
              }}
            />
            <TextField
              placeholder="Value"
              sx={{ flex: 1 }}
              slotProps={{ htmlInput: { 'aria-label': `Choice ${i + 1} value` } }}
              value={c.value}
              disabled={disabled}
              onChange={e => setChoices(choices.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
            />
            {!disabled && (
              <IconButton size="small" color="error" aria-label={`Remove choice ${i + 1}`} title="Remove" onClick={() => setChoices(choices.filter((_, j) => j !== i))}>
                <CloseIcon fontSize="small" />
              </IconButton>
            )}
          </Stack>
          <ErrorText>{issueFor('options', 'choices', i, 'value') ?? issueFor('options', 'choices', i, 'label')}</ErrorText>
        </Stack>
      ))}
      <ErrorText>{issueFor('options', 'choices')}</ErrorText>
      {!disabled && (
        <Box>
          <Button variant="outlined" onClick={() => setChoices([...choices, { label: `Option ${choices.length + 1}`, value: `option_${choices.length + 1}` }])}>
            + Add choice
          </Button>
        </Box>
      )}
    </Stack>
  );
}