import { useState, type ChangeEvent, type SubmitEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { FILE_TEMPLATE_KINDS, docxGuide, markdownStarter, type FieldDef } from '@opencms/shared';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Link from '@mui/material/Link';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Card, ErrorText, Muted } from '../../components/ui';
import { visuallyHidden } from '../../theme';
import type { ContentType, DocumentTemplate, InvalidDocxDetails } from '../../types/api';
import { ApiError, api, errorCode, errorMessage, formatBytes, uploadFile } from '../../utils/api';

const code = { fontFamily: 'monospace' } as const;

// What differs between Word and Markdown templates.
const KINDS = {
  docx: {
    accept: '.docx',
    makes: 'Exports from it are Word files.',
    intro: <>Type these in the Word document, in any formatting. A paragraph holding only a {'{{#…}}'} or {'{{/…}}'} line is
      removed from the result. Pictures aren’t filled in.</>,
    guide: (title: string, schema: FieldDef[]) => docxGuide(title, schema).map(l => `${'  '.repeat(l.depth)}${l.text}`).join('\n'),
    starter: '',
  },
  markdown: {
    accept: '.md,.markdown,text/markdown,text/plain',
    makes: 'Exports from it are Markdown files: the .md file, or a zip of it and a folder of its pictures when it fills any in.',
    intro: <>Type these in the Markdown file. A line holding only {'{{#…}}'} or {'{{/…}}'} tags is removed from the result, so
      list items and table rows repeat cleanly. Values are written as text; rich text keeps its formatting, and images and
      diagrams become pictures in the images folder.</>,
    guide: markdownStarter,
    starter: '&format=md',
  },
};

// An uploaded Word or Markdown template: its file (download, replace), name, the
// placeholders the content type offers, and warnings about placeholders that match no field.
export function FileTemplate({ projectId, kind, saved, contentType, schema, canEdit, onSaved }: {
  projectId: string;
  kind: keyof typeof FILE_TEMPLATE_KINDS;
  saved: DocumentTemplate;
  contentType: ContentType;
  schema: FieldDef[];
  canEdit: boolean;
  onSaved: (t: DocumentTemplate) => void;
}) {
  const navigate = useNavigate();
  const { label } = FILE_TEMPLATE_KINDS[kind];
  const k = KINDS[kind];
  const base = `/projects/${projectId}/templates`;
  const [name, setName] = useState(saved.name);
  const [error, setError] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setError('');
    setProblems([]);
    setBusy(true);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
      if (errorCode(err) === 'invalid_docx' || errorCode(err) === 'invalid_markdown') setProblems(((err as ApiError).details as InvalidDocxDetails).errors);
    } finally {
      setBusy(false);
    }
  }

  const rename = (e: SubmitEvent) => {
    e.preventDefault();
    void run(async () => onSaved(await api<DocumentTemplate>(`${base}/${saved.id}`, 'PUT', { name, version: saved.version })));
  };
  const replace = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void run(async () => onSaved(await uploadFile<DocumentTemplate>(`${base}/${saved.id}/file?version=${saved.version}`, file, 'PUT')));
  };
  const remove = () => {
    if (!confirm(`Delete "${saved.name}"? Earlier exports keep their files.`)) return;
    void run(async () => {
      await api(`${base}/${saved.id}`, 'DELETE');
      navigate(`/projects/${projectId}?tab=model`);
    });
  };

  return (
    <Stack spacing={3}>
      <Stack direction="row" spacing={2} sx={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <Box>
          <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography variant="h4" component="h1">{saved.name}</Typography>
            <Chip size="small" color="primary" variant="outlined" label={`${label} template`} />
            <Chip size="small" label={`v${saved.version}`} />
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>For {contentType.title} entries. {k.makes}</Typography>
        </Box>
        {canEdit && <Button variant="outlined" color="error" disabled={busy} onClick={remove} sx={{ flexShrink: 0 }}>Delete</Button>}
      </Stack>

      {error && (
        <Box role="alert">
          <ErrorText>{error}</ErrorText>
          {problems.length > 0 && (
            <Typography component="ul" variant="body2" color="error" sx={{ mt: 0.5, mb: 0, pl: 2.5 }}>{problems.map(p => <li key={p}>{p}</li>)}</Typography>
          )}
        </Box>
      )}

      <Card title="File">
        <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
          <Typography component="span" sx={{ fontWeight: 500 }}>{saved.file?.filename}</Typography>
          <Typography component="span" variant="body2" color="text.secondary">{saved.file && formatBytes(saved.file.size)} · {saved.placeholders ?? 0} placeholders</Typography>
          <Button variant="text" href={`/api${base}/${saved.id}/file`} download>Download</Button>
          {canEdit && (
            <Button variant="text" component="label" disabled={busy}>
              Replace file
              <Box component="input" type="file" accept={k.accept} sx={visuallyHidden} disabled={busy} onChange={replace} />
            </Button>
          )}
        </Stack>
        {saved.warnings.length > 0 && (
          <Typography component="ul" variant="body2" color="warning.main" aria-label="Warnings" sx={{ mt: 1.5, mb: 0, pl: 2.5 }}>
            {saved.warnings.map(w => <li key={w.message}>{w.message}</li>)}
          </Typography>
        )}
        {canEdit && (
          <Stack component="form" onSubmit={rename} direction="row" spacing={1.5} sx={{ alignItems: 'center', mt: 2, pt: 2, borderTop: 1, borderColor: 'divider' }}>
            <TextField label="Name" value={name} onChange={e => setName(e.target.value)} required />
            <Button type="submit" variant="outlined" disabled={busy || !name.trim() || name === saved.name}>Rename</Button>
          </Stack>
        )}
      </Card>

      <Card title="Placeholders">
        <Muted>{k.intro}</Muted>
        <Typography component="ul" variant="body2" sx={{ mt: 1.5, mb: 0, pl: 2.5, '& li + li': { mt: 0.5 }, '& code': code }}>
          <li><code>{'{{field}}'}</code> a value (lists print as “a, b”, checkboxes as Yes / No), <code>{'{{group.field}}'}</code> inside a group</li>
          <li><code>{'{{#list}}…{{/list}}'}</code> repeats for each item; <code>{'{{.}}'}</code> is the item of a plain list</li>
          <li><code>{'{{#field}}…{{/field}}'}</code> only when filled in or checked, <code>{'{{^field}}…{{/field}}'}</code> when not</li>
          <li><code>{'{{#field=Label}}…{{/field=Label}}'}</code> only for that value; in blocks, <code>{'{{#$block=uid}}'}</code></li>
          <li><code>{'{{$title}}'}</code>, <code>{'{{$locale}}'}</code>, <code>{'{{$date}}'}</code> the entry’s title, the language and the export date</li>
        </Typography>
        <Typography variant="body2" sx={{ mt: 2, fontWeight: 500 }}>Every field of {contentType.title}:</Typography>
        <Box component="pre" aria-label="Placeholders for this content type"
          sx={{ ...code, mt: 0.5, mb: 0, maxHeight: 384, overflow: 'auto', borderRadius: 1, bgcolor: 'action.hover', p: 1.5, fontSize: 12 }}>
          {k.guide(contentType.title, schema)}
        </Box>
        <Link href={`/api${base}/starter?contentType=${contentType.uid}${k.starter}`} download variant="body2" sx={{ display: 'inline-block', mt: 1.5 }}>
          Download a starter file with all of them
        </Link>
      </Card>
    </Stack>
  );
}
