import { useMemo } from 'react';
import {
  FILE_TEMPLATE_KINDS, fallbackChain, isFileTemplate, localizedValues, renderHtml, resolveDocument, type EntryValues, type FieldDef, type Locale, type Translations,
} from '@opencms/shared';
import Box from '@mui/material/Box';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import { Card, ErrorText, Loading, Muted } from '../../components/ui';
import { errorMessage } from '../../utils/api';
import { useDebounced } from '../../utils/useDebounced';
import { useDocumentTemplate, usePreviewSources, type TemplateChoice } from './documentPreview';

// Preview of the entry as a document, in the template and language chosen here, which the
// editor's Export menu uses too. The preview is built in the browser with the same code
// the server uses (it matches the PDF; the Word file can add Word-only parts such as a
// table of contents).
export function DocumentPanel({ projectId, contentTypeUid, schema, values, translations, locales, defaultLocale, title, choice, locale, onLocale }: {
  projectId: string;
  contentTypeUid: string;
  schema: FieldDef[];
  values: EntryValues;                    // in the default locale
  translations: Translations;
  locales: Locale[];
  defaultLocale: string;
  title: string;
  choice: TemplateChoice;
  locale: string;                         // the language previewed (and exported)
  onLocale: (code: string) => void;
}) {
  const { templates, templateId, setTemplateId, template } = useDocumentTemplate(projectId, contentTypeUid, choice);
  const debouncedValues = useDebounced(values, 500);
  const previewValues = useMemo(
    () => (locale === defaultLocale ? debouncedValues : localizedValues(schema, debouncedValues, translations, fallbackChain(locales, defaultLocale, locale))),
    [locale, defaultLocale, debouncedValues, schema, translations, locales],
  );
  const { refs, images } = usePreviewSources();
  const fileKind = template.data?.kind === 'docx' || template.data?.kind === 'markdown' ? FILE_TEMPLATE_KINDS[template.data.kind].label : null;
  const preview = useMemo(() => {
    if (!template.data || isFileTemplate(template.data.kind)) return null;
    try {
      const ir = resolveDocument(template.data, schema, previewValues, 'pdf', title, refs, images);
      return { html: renderHtml(ir, { imageOrigin: window.location.origin }) };
    } catch (err) {
      return { error: errorMessage(err) };
    }
  }, [template.data, schema, previewValues, title, refs, images]);

  return (
    <Card title="Document">
      <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center', mb: 2 }}>
        <TextField select label="Template" value={templateId} onChange={e => setTemplateId(e.target.value)} sx={{ minWidth: 200 }}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
          {templates.data?.map(t => <MenuItem key={t.id} value={t.id}>{t.name}{isFileTemplate(t.kind) ? ` (${FILE_TEMPLATE_KINDS[t.kind].label})` : ''}</MenuItem>)}
          <MenuItem value="">Default (all fields)</MenuItem>
        </TextField>
        {locales.length > 1 && (
          <TextField select label="Language" value={locale} onChange={e => onLocale(e.target.value)} sx={{ minWidth: 160 }}>
            {locales.map(l => <MenuItem key={l.code} value={l.code}>{l.name}</MenuItem>)}
          </TextField>
        )}
        <Muted>Export, at the top, makes the file from this template{locales.length > 1 ? ' and language' : ''}.</Muted>
      </Stack>
      <ErrorText>{templates.error || template.error}</ErrorText>

      {fileKind && <Muted>“{template.data!.name}” is a {fileKind} template: it’s filled in when you export, so there’s no preview here.</Muted>}
      {(templates.loading || template.loading) && !preview && !fileKind && <Loading />}
      {preview?.error && <ErrorText>{preview.error}</ErrorText>}
      {preview?.html && (
        <>
          <Muted>Preview of the current values. Page headers, footers and page breaks appear in the exported file.</Muted>
          {/* sandbox="": no scripts, no same-origin access; the HTML also carries a strict CSP. */}
          <Box
            component="iframe"
            title="Document preview"
            sandbox=""
            srcDoc={preview.html}
            // The document is a white page, in dark mode too.
            sx={{ display: 'block', mt: 1, width: '100%', height: '70vh', border: 1, borderColor: 'divider', borderRadius: 1, bgcolor: 'common.white' }}
          />
        </>
      )}
    </Card>
  );
}
