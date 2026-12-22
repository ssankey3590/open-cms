import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useLeaveGuard } from '../../utils/useLeaveGuard';
import {
  FONTS,
  OUTPUT_FORMATS,
  OUTPUT_FORMAT_LABELS,
  initialValues,
  resolveDocument,
  resolveSchema,
  validateTemplate,
  type DocumentTemplateDef,
  type FieldDef,
  type OutputFormat,
  type TemplateIssue,
} from '@opencms/shared';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { AppShell } from '../../components/AppShell';
import { DocumentPreviewFrame } from '../../components/DocumentPreviewFrame';
import { ResizableSplit } from '../../components/ResizableSplit';
import { Card, ErrorText, Loading, Muted } from '../../components/ui';
import type { ContentType, DocumentTemplate, Entry, EntryList, GlobalField, InvalidTemplateDetails, ProjectAccess } from '../../types/api';
import { ApiError, api, errorCode, errorMessage } from '../../utils/api';
import { appendBlock, blockKey, blockSummary, getBlock, issueBlock, moveBlock, newBlock, placeBlock, removeBlock, siblingBlocks, updateBlock, type BlockPath } from '../../utils/blockTree';
import { applyVariableToBlock, itemFields, pathOptions, scopesAt, templateVariables, type TemplateVariable } from '../../utils/templatePaths';
import { previewImages } from '../../utils/documentImages';
import { renderDocumentPreviewHtml } from '../../utils/previewSplit';
import { stickyEditorBarSx, stickyEditorBodySx, stickyEditorShellSx } from '../../utils/stickyLayout';
import { useApi } from '../../utils/useApi';
import { useDebounced } from '../../utils/useDebounced';
import { BlockSettings } from './BlockSettings';
import { BlockTree } from './BlockTree';
import { FileTemplate } from './FileTemplate';
import { VariablesPanel } from './VariablesPanel';

export function TemplateEditorPage() {
  const { projectId, templateId } = useParams<{ projectId: string; templateId: string }>();
  const base = `/projects/${projectId}`;
  const template = useApi<DocumentTemplate>(`${base}/templates/${templateId}`, { onlyThisPath: true });
  const contentType = useApi<ContentType>(template.data ? `${base}/content-types/${template.data.contentTypeUid}` : null);
  const globals = useApi<GlobalField[]>(`${base}/global-fields`);
  const access = useApi<ProjectAccess>(`${base}/me`);

  const back = { label: 'Content model', to: `/projects/${projectId}?tab=model` };
  const loading = template.loading || contentType.loading || globals.loading || access.loading;
  if (loading && !template.data) return <AppShell breadcrumbs={[back]}><Loading /></AppShell>;
  if (!template.data || !contentType.data || !globals.data || !access.data) {
    const error = template.error || contentType.error || globals.error || access.error;
    return <AppShell breadcrumbs={[back]}>{error ? <ErrorText>{error}</ErrorText> : <Loading />}</AppShell>;
  }

  const globalMap = Object.fromEntries(globals.data.map(g => [g.uid, { title: g.title, schema: g.schema }]));
  const schema = resolveSchema(contentType.data.schema, globalMap);
  const canEdit = access.data.permissions.includes('templates.manage');
  if (template.data.kind === 'docx' || template.data.kind === 'markdown') {
    return (
      <AppShell breadcrumbs={[back]}>
        <FileTemplate key={template.data.version} projectId={projectId!} kind={template.data.kind} saved={template.data} contentType={contentType.data} schema={schema} canEdit={canEdit} onSaved={t => template.setData(t)} />
      </AppShell>
    );
  }
  return (
    <AppShell breadcrumbs={[back]} fullWidth lockedViewport>
      <Editor
        key={template.data.version}
        projectId={projectId!}
        saved={template.data}
        contentType={contentType.data}
        schema={schema}
        canEdit={canEdit}
        onSaved={t => template.setData(t)}
        onReload={template.reload}
      />
    </AppShell>
  );
}

interface Draft extends DocumentTemplateDef { name: string }

function Editor({ projectId, saved, contentType, schema, canEdit, onSaved, onReload }: {
  projectId: string;
  saved: DocumentTemplate;
  contentType: ContentType;
  schema: FieldDef[];
  canEdit: boolean;
  onSaved: (t: DocumentTemplate) => void;
  onReload: () => void;
}) {
  const navigate = useNavigate();
  const initial: Draft = { name: saved.name, layout: saved.layout, theme: saved.theme, page: saved.page };
  const [draft, setDraft] = useState<Draft>(initial);
  const [selected, setSelected] = useState<BlockPath | null>(saved.layout.length ? [0] : null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [serverErrors, setServerErrors] = useState<TemplateIssue[]>([]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);

  const { errors, warnings } = useMemo(() => {
    const r = validateTemplate({ layout: draft.layout, theme: draft.theme, page: draft.page }, schema);
    return { errors: r.errors.length ? r.errors : serverErrors, warnings: r.warnings };
  }, [draft.layout, draft.theme, draft.page, schema, serverErrors]);

  const issuesByBlock = useMemo(() => {
    const map = new Map<string, TemplateIssue[]>();
    for (const i of [...errors, ...warnings]) {
      // Theme and page problems have paths that don't start with a block index.
      const key = typeof i.path[0] === 'number' ? blockKey(issueBlock(i.path)) : '';
      map.set(key, [...(map.get(key) ?? []), i]);
    }
    return map;
  }, [errors, warnings]);

  const allowLeaving = useLeaveGuard(dirty);

  const setLayout = (layout: Draft['layout']) => { setDraft(d => ({ ...d, layout })); setServerErrors([]); };
  // Moves a block among its siblings (drag and drop, or "Place after") and keeps it selected.
  const place = (path: BlockPath, after: number) => { const p = placeBlock(draft.layout, path, after); setLayout(p.blocks); setSelected(p.path); };

  async function save() {
    setSaving(true);
    setError('');
    try {
      onSaved(await api<DocumentTemplate>(`/projects/${projectId}/templates/${saved.id}`, 'PUT', { ...draft, version: saved.version }));
    } catch (err) {
      if (errorCode(err) === 'invalid_template') setServerErrors(((err as ApiError).details as InvalidTemplateDetails).errors);
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!confirm(`Delete the template "${saved.name}"? Files already exported with it are kept.`)) return;
    try {
      await api(`/projects/${projectId}/templates/${saved.id}`, 'DELETE');
      allowLeaving();
      navigate(`/projects/${projectId}?tab=model`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const block = selected ? getBlock(draft.layout, selected) : undefined;
  const scopes = useMemo(() => (selected ? scopesAt(draft.layout, selected, schema) : []), [draft.layout, selected, schema]);
  const variables = useMemo(() => templateVariables(schema, scopes, block), [schema, scopes, block]);
  const general = issuesByBlock.get('') ?? [];

  function handleApplyVariable(variable: TemplateVariable) {
    if (!selected || !block || !canEdit) return;
    const updated = applyVariableToBlock(block, variable);
    if (updated) setLayout(updateBlock(draft.layout, selected, () => updated));
  }

  return (
    <Box sx={stickyEditorShellSx}>
      <Stack direction="row" spacing={2} useFlexGap sx={{ ...stickyEditorBarSx, alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <Box>
          <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography variant="h4" component="h1">{draft.name || saved.name}</Typography>
            <Chip size="small" label="Template" />
            <Chip size="small" label={`v${saved.version}`} />
            {dirty && <Chip size="small" color="warning" label="Unsaved changes" />}
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>For {contentType.title}</Typography>
        </Box>
        {canEdit && (
          <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
            <Button variant="outlined" color="error" onClick={remove}>Delete</Button>
            <Button variant="outlined" disabled={!dirty || saving} onClick={() => { setDraft(initial); setServerErrors([]); }}>Discard</Button>
            <Button variant="contained" disabled={!dirty || saving || errors.length > 0} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</Button>
          </Stack>
        )}
      </Stack>

      <Box sx={stickyEditorBodySx}>
      <Stack spacing={3}>
      {error && (
        <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
          <ErrorText>{error}</ErrorText>
          {error.includes('changed by someone else') && <Button variant="outlined" onClick={onReload}>Reload</Button>}
        </Stack>
      )}
      {!canEdit && <Muted>You can view this template but not change it.</Muted>}

      <ResizableSplit
        storageKey="template-preview"
        desktopBreakpoint="lg"
        defaultLeftPercent={50}
        minLeftPercent={30}
        maxLeftPercent={72}
        ariaLabel="Resize template preview"
        stickyRight
        rightStickyTop={0}
        left={(
          <Stack spacing={3} sx={{ minWidth: 0 }}>
            <Card title="Blocks">
              {general.map((i, n) => <ErrorText key={n}>{i.message}</ErrorText>)}
              <Box sx={{ maxHeight: { lg: 300 }, overflowY: { lg: 'auto' }, pr: { lg: 0.5 } }}>
                <BlockTree
                  layout={draft.layout}
                  selected={selected}
                  onSelect={setSelected}
                  onMove={(path, delta) => { const m = moveBlock(draft.layout, path, delta); setLayout(m.blocks); setSelected(m.path); }}
                  onPlace={place}
                  onRemove={path => { setLayout(removeBlock(draft.layout, path)); setSelected(null); }}
                  onAdd={(parent, type) => { const a = appendBlock(draft.layout, parent, newBlock(type)); setLayout(a.blocks); setSelected(a.path); }}
                  issueCounts={new Map([...issuesByBlock].map(([k, v]) => [k, v.length]))}
                  canEdit={canEdit}
                />
              </Box>
            </Card>

            {selected && block && (
              <Card title="Block settings">
                <BlockSettings
                  key={blockKey(selected)}
                  block={block}
                  onChange={b => setLayout(updateBlock(draft.layout, selected, () => b))}
                  siblings={siblingBlocks(draft.layout, selected).map(blockSummary)}
                  index={selected[selected.length - 1]!}
                  onPlace={after => place(selected, after)}
                  issues={issuesByBlock.get(blockKey(selected)) ?? []}
                  paths={pathOptions(schema, scopes, block)}
                  variables={variables}
                  itemFields={'path' in block && block.path ? itemFields(block.path, schema, scopes) : []}
                  canEdit={canEdit}
                />
              </Card>
            )}

            <VariablesPanel
              catalog={variables}
              selectedBlock={block}
              canEdit={canEdit}
              onApply={handleApplyVariable}
            />

            <PageAndTheme draft={draft} setDraft={setDraft} canEdit={canEdit} />
          </Stack>
        )}
        right={(
          <Preview projectId={projectId} contentType={contentType} schema={schema} template={draft} />
        )}
      />
      </Stack>
      </Box>
    </Box>
  );
}

function PageAndTheme({ draft, setDraft, canEdit }: { draft: Draft; setDraft: (fn: (d: Draft) => Draft) => void; canEdit: boolean }) {
  const disabled = !canEdit;
  const setPage = (patch: Partial<Draft['page']>) => setDraft(d => ({ ...d, page: { ...d.page, ...patch } }));
  const setTheme = (patch: Partial<Draft['theme']>) => setDraft(d => ({ ...d, theme: { ...d.theme, ...patch } }));
  const { page, theme } = draft;
  return (
    <Card title="Page and style">
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { sm: '1fr 1fr' } }}>
        <TextField label="Template name" value={draft.name} disabled={disabled} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))}
          slotProps={{ htmlInput: { maxLength: 120 } }} />
        <TextField select label="Paper size" value={page.size} disabled={disabled} onChange={e => setPage({ size: e.target.value as 'A4' | 'Letter' })}>
          <MenuItem value="A4">A4</MenuItem>
          <MenuItem value="Letter">US Letter</MenuItem>
        </TextField>
        {(['top', 'right', 'bottom', 'left'] as const).map(side => (
          <TextField key={side} label={`Margin ${side} (mm)`} type="number" value={page.margins[side]} disabled={disabled}
            onChange={e => setPage({ margins: { ...page.margins, [side]: Number(e.target.value) } })}
            slotProps={{ htmlInput: { min: 0, max: 60 } }} />
        ))}
        {(['header', 'footer'] as const).map(band => (['left', 'right'] as const).map(pos => (
          <TextField key={`${band}-${pos}`} label={`${band === 'header' ? 'Header' : 'Footer'}, ${pos}`} value={page[band][pos]} disabled={disabled}
            onChange={e => setPage({ [band]: { ...page[band], [pos]: e.target.value } })}
            slotProps={{ htmlInput: { maxLength: 200 } }} />
        )))}
        <TextField select label="Heading font" value={theme.headingFont} disabled={disabled} onChange={e => setTheme({ headingFont: e.target.value as typeof theme.headingFont })}>
          {FONTS.map(f => <MenuItem key={f} value={f}>{f}</MenuItem>)}
        </TextField>
        <TextField select label="Body font" value={theme.bodyFont} disabled={disabled} onChange={e => setTheme({ bodyFont: e.target.value as typeof theme.bodyFont })}>
          {FONTS.map(f => <MenuItem key={f} value={f}>{f}</MenuItem>)}
        </TextField>
        <TextField label="Accent color" type="color" value={theme.color} disabled={disabled} onChange={e => setTheme({ color: e.target.value.toUpperCase() })}
          sx={{ width: 120, '& input': { height: 24, p: 0.5, cursor: 'pointer' } }} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField label="Text size (pt)" type="number" value={theme.fontSize} disabled={disabled} onChange={e => setTheme({ fontSize: Number(e.target.value) })}
          slotProps={{ htmlInput: { min: 8, max: 16, step: 0.5 } }} />
      </Box>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5 }}>
        Headers and footers can use placeholders, and <Box component="code" sx={{ fontFamily: 'monospace' }}>{'{{$page}}'}</Box> for the page number.
      </Typography>
    </Card>
  );
}

// The template applied to an entry of the content type (or to an empty form).
function Preview({ projectId, contentType, schema, template }: { projectId: string; contentType: ContentType; schema: FieldDef[]; template: Draft }) {
  const entries = useApi<EntryList>(`/projects/${projectId}/entries?contentType=${contentType.uid}&limit=50`);
  const [entryId, setEntryId] = useState('');
  const [format, setFormat] = useState<OutputFormat>('pdf');
  const chosen = entryId || entries.data?.items[0]?.id || '';
  const entry = useApi<Entry>(chosen ? `/projects/${projectId}/entries/${chosen}` : null);

  const values = useMemo(
    () => (chosen && entry.data?.id === chosen ? { ...initialValues(schema), ...entry.data.fields } : initialValues(schema)),
    [chosen, entry.data, schema],
  );
  const debounced = useDebounced(template, 300);
  const preview = useMemo(() => {
    try {
      const title = (values[contentType.titleField] as string | undefined) ?? '';
      const shown = entry.data?.id === chosen ? entry.data : null;
      const refs = Object.fromEntries([
        ...Object.entries(shown?.referenced ?? {}).map(([id, e]) => [id, e.title]),
        ...Object.entries(shown?.assets ?? {}).map(([id, a]) => [id, a.title]),
      ]);
      const ir = resolveDocument(debounced, schema, values, format, title, refs, previewImages(shown?.assets ?? {}, shown?.diagrams));
      return { html: renderDocumentPreviewHtml(ir, window.location.origin) };
    } catch (err) {
      return { error: errorMessage(err) };
    }
  }, [debounced, schema, values, format, contentType.titleField, entry.data, chosen]);

  return (
    <Card title="Preview">
      <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'flex-end', mb: 1.5 }}>
        <TextField select label="Entry" value={chosen} onChange={e => setEntryId(e.target.value)} sx={{ minWidth: 200 }}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
          {entries.data?.items.map(e => <MenuItem key={e.id} value={e.id}>{e.title || 'Untitled'}</MenuItem>)}
          <MenuItem value="">An empty form</MenuItem>
        </TextField>
        <TextField select label="Show as" value={format} onChange={e => setFormat(e.target.value as OutputFormat)} sx={{ minWidth: 120 }}>
          {OUTPUT_FORMATS.map(f => <MenuItem key={f} value={f}>{OUTPUT_FORMAT_LABELS[f]}</MenuItem>)}
        </TextField>
      </Stack>
      {preview.error ? <ErrorText>{preview.error}</ErrorText> : preview.html ? (
        <DocumentPreviewFrame
          html={preview.html}
          title="Template preview"
          subtitle="Live preview of this template."
        />
      ) : null}
    </Card>
  );
}