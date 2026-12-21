import { useDeferredValue, useMemo, useState } from 'react';
import { isFileTemplate, setValueAt, targetAt, valueAt, type EntryValues, type FieldDef } from '@opencms/shared';
import Box from '@mui/material/Box';
import Breadcrumbs from '@mui/material/Breadcrumbs';
import Button from '@mui/material/Button';
import FormControlLabel from '@mui/material/FormControlLabel';
import Link from '@mui/material/Link';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { ResizableSplit } from '../../components/ResizableSplit';
import { FormRenderer } from '../../components/form/FormRenderer';
import { ErrorText, Loading, Muted } from '../../components/ui';
import { errorMessage } from '../../utils/api';
import { documentViewPage } from '../../utils/documentView';
import { isUnder } from '../../utils/entrySteps';
import { stickyMaxHeight, stickyTopFor } from '../../utils/stickyLayout';
import { DocumentSurface, type SurfaceJump } from './DocumentSurface';
import { useDocumentTemplate, usePreviewSources, type TemplateChoice } from './documentPreview';

// The entry editor's document view (docs/design.md §6): the entry as its document, laid
// out on pages, where clicking a part opens its field in the panel beside it. It edits
// the same values as the form (same autosave, versions and workflow); the page is the
// template's own rendering, so it shows what the PDF prints. Word templates have no
// HTML rendering, so only block templates and the generated default are offered.
// The template shown is the editor's choice, which its Export menu uses too. The print view
// shows the pages exactly as the export prints them: no marks, slots or names of empty fields,
// and nothing to click.
export function DocumentEditor({ projectId, contentTypeUid, schema, values, onChange, errors, showRequired, disabled, title, choice, formKey, jump, onScrolledTo }: {
  projectId: string;
  contentTypeUid: string;
  schema: FieldDef[];
  values: EntryValues;
  onChange: (values: EntryValues) => void;
  errors: Record<string, string>;
  showRequired: boolean;              // the full check is on: list what needs attention
  disabled: boolean;
  title: string;
  choice: TemplateChoice;
  formKey: number;                    // bumped when values are replaced from outside
  jump: SurfaceJump | null;           // a step to go to (its paths), once per `seq`
  onScrolledTo: (path: string) => void;   // the first part in sight, as the page scrolls
}) {
  const { templates, templateId, setTemplateId, template } = useDocumentTemplate(projectId, contentTypeUid, choice, true);
  const { refs, images } = usePreviewSources();
  // Typing stays quick on long documents: the page catches up in the background.
  const shownValues = useDeferredValue(values);
  const [selected, setSelected] = useState<string | null>(null);
  const [print, setPrint] = useState(false);

  const page = useMemo(() => {
    if (!template.data || isFileTemplate(template.data.kind)) return null;
    try {
      const { html, paths } = documentViewPage(template.data, schema, shownValues, title, refs, images, { print, imageOrigin: window.location.origin });
      return { html, paths };
    } catch (err) {
      return { error: errorMessage(err) };
    }
  }, [template.data, schema, shownValues, title, refs, images, print]);

  // A step to go to, once the page shows the latest values (a page just added must be on
  // it): the page scrolls to where the step starts, or, when the template doesn't print it,
  // its first field opens in the panel. Decided while rendering, once per request.
  const [handledJump, setHandledJump] = useState(0);
  const [surfaceJump, setSurfaceJump] = useState<SurfaceJump | null>(null);
  // The print view marks nothing to go to: a step leaves it, then goes there.
  if (jump && jump.seq !== handledJump && print) {
    setPrint(false);
  } else if (jump && jump.seq !== handledJump && page?.paths && shownValues === values) {
    setHandledJump(jump.seq);
    if ([...page.paths].some(p => isUnder(p, jump.paths))) {
      setSelected(null);   // an open field would pull the page back to it as it changes
      setSurfaceJump(jump);
    } else if (jump.paths[0]) {
      setSelected(jump.paths[0]);
    }
  }

  const blockTemplates = templates.data?.filter(t => !isFileTemplate(t.kind)) ?? [];
  const hasFileTemplates = blockTemplates.length !== (templates.data?.length ?? 0);
  // Top-level fields the template doesn't show anywhere.
  const missing = page?.paths && !print ? schema.filter(f => ![...page.paths].some(p => p === f.uid || p.startsWith(`${f.uid}.`))) : [];

  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
        <TextField select label="Template" value={templateId} onChange={e => { setTemplateId(e.target.value); setSurfaceJump(null); }} sx={{ minWidth: 220 }}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
          {blockTemplates.map(t => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
          <MenuItem value="">Default (all fields)</MenuItem>
        </TextField>
        <FormControlLabel label="Print view"
          control={<Switch checked={print} onChange={e => { setPrint(e.target.checked); setSelected(null); }} />} />
        <Muted>{print
          ? 'The document as its PDF prints it. Turn off Print view to change it.'
          : 'Click any part of the document to change it. Grey boxes are empty fields and sections that show once they’re filled in.'}</Muted>
      </Stack>
      <ErrorText>{templates.error || template.error}</ErrorText>

      {print ? (
        <Box sx={{ minWidth: 0 }}>
          {!page && !templates.error && !template.error && <Loading />}
          {page?.error && <ErrorText>{page.error}</ErrorText>}
          {/* Remounted with another template, so the frame starts from its HTML. */}
          {page?.html && <DocumentSurface key={templateId} html={page.html} selected={selected} onSelect={setSelected} jump={surfaceJump} onScrolledTo={onScrolledTo} />}
        </Box>
      ) : (
        <ResizableSplit
          storageKey="document-editor"
          desktopBreakpoint="md"
          defaultLeftPercent={66}
          minLeftPercent={35}
          maxLeftPercent={78}
          ariaLabel="Resize document preview"
          stickyRight
          rightStickyTop={stickyTopFor('editorSidebar')}
          left={(
            <Box sx={{ minWidth: 0 }}>
              {!page && !templates.error && !template.error && <Loading />}
              {page?.error && <ErrorText>{page.error}</ErrorText>}
              {/* Remounted with another template, so the frame starts from its HTML. */}
              {page?.html && <DocumentSurface key={templateId} html={page.html} selected={selected} onSelect={setSelected} jump={surfaceJump} onScrolledTo={onScrolledTo} />}
            </Box>
          )}
          right={(
            <Paper component="aside" aria-label={selected ? 'Edit field' : 'Document'} variant="outlined"
              sx={{ p: 2, borderRadius: 2.5, maxHeight: { md: stickyMaxHeight('editorSidebar') }, overflowY: 'auto' }}>
              {selected ? (
                <FieldPanel
                  key={`${formKey}:${selected}`}
                  schema={schema} values={values} path={selected} onChange={onChange} errors={errors} disabled={disabled}
                  onSelect={setSelected} onClose={() => setSelected(null)}
                />
              ) : (
                <Stack spacing={2.5}>
                  {showRequired && Object.keys(errors).length > 0 && (
                    <Box>
                      <Typography variant="subtitle2" component="h2" color="error" sx={{ mb: 0.5 }}>Needs attention</Typography>
                      <PathList schema={schema} values={values} paths={Object.keys(errors)} onSelect={setSelected} detail={p => errors[p]} />
                    </Box>
                  )}
                  {missing.length > 0 && (
                    <Box>
                      <Typography variant="subtitle2" component="h2">Not in this document</Typography>
                      <Muted>The template doesn’t print these fields. Fill them in here.</Muted>
                      <PathList schema={schema} values={values} paths={missing.map(f => f.uid)} onSelect={setSelected} />
                    </Box>
                  )}
                  <Muted>Select a part of the document to change it here.</Muted>
                  {hasFileTemplates && <Muted>Word and Markdown templates aren’t shown here: to export with one, choose it in the form view’s Preview.</Muted>}
                </Stack>
              )}
            </Paper>
          )}
        />
      )}
    </Stack>
  );
}

const asObject = (v: unknown): EntryValues => (v && typeof v === 'object' && !Array.isArray(v) ? (v as EntryValues) : {});

// The field (or list item) at `path`, with the way to it: each step opens that part.
export function FieldPanel({ schema, values, path, onChange, errors, disabled, onSelect, onClose }: {
  schema: FieldDef[];
  values: EntryValues;
  path: string;
  onChange: (values: EntryValues) => void;
  errors: Record<string, string>;
  disabled: boolean;
  onSelect: (path: string) => void;
  onClose: () => void;
}) {
  const found = targetAt(schema, values, path);
  if (!found) {
    return (
      <Stack spacing={2}>
        <Muted>This part of the document isn’t there any more.</Muted>
        <Box><Button variant="outlined" onClick={onClose}>Back</Button></Box>
      </Stack>
    );
  }
  const { target, crumbs } = found;
  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <Breadcrumbs aria-label="Field" sx={{ typography: 'body2', minWidth: 0 }}>
          {crumbs.map((c, i) => (i === crumbs.length - 1
            ? <Typography key={c.path} variant="body2" sx={{ fontWeight: 500 }} aria-current="location">{c.label}</Typography>
            : <Link key={c.path} component="button" type="button" variant="body2" onClick={() => onSelect(c.path)}>{c.label}</Link>))}
        </Breadcrumbs>
        <Button variant="outlined" size="small" onClick={onClose} sx={{ flexShrink: 0 }}>Done</Button>
      </Stack>
      {target.kind === 'field' ? (
        <FormRenderer
          fields={[target.field]}
          values={asObject(valueAt(values, target.parentPath))}
          onChange={v => onChange(target.parentPath ? setValueAt(values, target.parentPath, v) : v)}
          errors={errors}
          disabled={disabled}
          pathPrefix={target.parentPath}
        />
      ) : (
        <FormRenderer
          fields={target.fields}
          values={asObject(valueAt(values, target.path))}
          onChange={v => onChange(setValueAt(values, target.path, v))}
          errors={errors}
          disabled={disabled}
          pathPrefix={target.path}
        />
      )}
    </Stack>
  );
}

// Paths as links named by their way through the fields ("Contacts › 2 › Email").
export function PathList({ schema, values, paths, onSelect, detail }: {
  schema: FieldDef[];
  values: EntryValues;
  paths: string[];
  onSelect: (path: string) => void;
  detail?: (path: string) => string | undefined;
}) {
  return (
    <Stack component="ul" spacing={0.5} sx={{ listStyle: 'none', p: 0, m: 0, mt: 0.5 }}>
      {paths.map(p => {
        const found = targetAt(schema, values, p);
        const label = found ? found.crumbs.map(c => c.label).join(' › ') : p;
        return (
          <li key={p}>
            <Link component="button" type="button" variant="body2" onClick={() => onSelect(found?.target.path ?? p)} sx={{ textAlign: 'left' }}>{label}</Link>
            {detail?.(p) && <Typography component="span" variant="body2" color="text.secondary">: {detail(p)}</Typography>}
          </li>
        );
      })}
    </Stack>
  );
}