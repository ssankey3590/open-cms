import { useState, type SubmitEvent } from 'react';
import { FILE_TEMPLATE_KINDS, isFileTemplate } from '@opencms/shared';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Link from '@mui/material/Link';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Card, ErrorText, Loading, Muted } from '../../components/ui';
import { visuallyHidden } from '../../theme';
import type { BlueprintSummary, InvalidDocxDetails, ProjectAccess, SchemaSummary, Taxonomy, TemplateSummary } from '../../types/api';
import { ApiError, api, errorCode, errorMessage, uploadFile } from '../../utils/api';
import { useApi } from '../../utils/useApi';

// A row of a list: what it is on the left, details on the right.
const row = { justifyContent: 'space-between', gap: 2 } as const;
// A form below a card's list.
const formBelow = { alignItems: 'center', mt: 2, pt: 2, borderTop: 1, borderColor: 'divider' } as const;

export function ContentModelTab({ projectId, access }: { projectId: string; access: ProjectAccess }) {
  const can = (p: string) => access.permissions.includes(p as never);
  return (
    <Stack spacing={3}>
      <SchemaList
        projectId={projectId}
        endpoint="content-types"
        title="Content types"
        empty="No content types yet. A content type defines the fields of a kind of entry (a blog post, a requirements document…)."
        canCreate={can('content_types.manage')}
      />
      <SchemaList
        projectId={projectId}
        endpoint="global-fields"
        title="Global fields"
        empty="No global fields yet. A global field is a reusable group of fields (an address, a contact) that content types can include."
        canCreate={can('global_fields.manage')}
      />
      <SchemaList
        projectId={projectId}
        endpoint="reusable-blocks"
        title="Reusable blocks"
        empty="No reusable blocks yet. A reusable block is a block type (an image with a caption, a quote…) defined once, which the modular blocks fields of many content types can offer."
        canCreate={can('reusable_blocks.manage')}
      />
      <SchemaList
        projectId={projectId}
        endpoint="block-groups"
        title="Block groups"
        empty="No block groups yet. A block group is a set of block options (text, image, table…) saved once, which many modular blocks fields offer: the steps of one content type, or content types across the project. Save one from a blocks field in the content type builder, or create one here."
        canCreate={can('reusable_blocks.manage')}
      />
      <TaxonomyList projectId={projectId} canCreate={can('taxonomies.manage')} />
      <TemplateList projectId={projectId} canCreate={can('templates.manage')} />
      {(can('content_types.manage') || can('global_fields.manage')) && <Blueprints projectId={projectId} can={can} />}
    </Stack>
  );
}

// Document templates for exporting entries. Every content type also has a generated
// default, so this list can be empty and exports still work.
function TemplateList({ projectId, canCreate }: { projectId: string; canCreate: boolean }) {
  const navigate = useNavigate();
  const templates = useApi<TemplateSummary[]>(`/projects/${projectId}/templates`);
  const contentTypes = useApi<SchemaSummary[]>(`/projects/${projectId}/content-types`);
  const [contentType, setContentType] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const typeTitle = (uid: string) => contentTypes.data?.find(ct => ct.uid === uid)?.title ?? uid;
  const chosenType = contentType || contentTypes.data?.[0]?.uid || '';

  async function handleCreate(e: SubmitEvent) {
    e.preventDefault();
    setError('');
    try {
      const created = await api<{ id: string }>(`/projects/${projectId}/templates`, 'POST', { contentType: chosenType, name });
      navigate(`/projects/${projectId}/templates/${created.id}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  // A Word or Markdown file with {{placeholders}}, named after the file unless a name is given.
  const [problems, setProblems] = useState<string[]>([]);
  async function handleUpload(file: File, kind: 'docx' | 'markdown') {
    setError('');
    setProblems([]);
    const query = new URLSearchParams({ contentType: chosenType, name: name.trim() || file.name.replace(/\.(docx|md|markdown)$/i, '') });
    try {
      const created = await uploadFile<{ id: string }>(`/projects/${projectId}/templates/${kind}?${query}`, file);
      navigate(`/projects/${projectId}/templates/${created.id}`);
    } catch (err) {
      setError(errorMessage(err));
      if (errorCode(err) === 'invalid_docx' || errorCode(err) === 'invalid_markdown') setProblems(((err as ApiError).details as InvalidDocxDetails).errors);
    }
  }
  const uploadInput = (kind: 'docx' | 'markdown', accept: string) => (
    <Box component="input" type="file" accept={accept} sx={visuallyHidden} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void handleUpload(f, kind); }} />
  );

  return (
    <Card title="Document templates">
      {templates.loading && <Loading />}
      <ErrorText>{templates.error}</ErrorText>
      {templates.data?.length === 0 && (
        <Muted>No templates yet. Entries can still be exported with a default layout that lists every field; a template lets you design the document.</Muted>
      )}
      <List disablePadding>
        {templates.data?.map(t => (
          <ListItem key={t.id} divider disableGutters sx={row}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <Link component={RouterLink} to={`/projects/${projectId}/templates/${t.id}`} underline="hover" sx={{ fontWeight: 500 }}>{t.name}</Link>
              {isFileTemplate(t.kind) && <Chip size="small" color="primary" variant="outlined" label={FILE_TEMPLATE_KINDS[t.kind].label} />}
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{typeTitle(t.contentTypeUid)} · v{t.version}</Typography>
          </ListItem>
        ))}
      </List>
      {canCreate && (contentTypes.data?.length ?? 0) > 0 && (
        <Stack component="form" onSubmit={e => void handleCreate(e)} direction="row" spacing={2} useFlexGap sx={{ ...formBelow, flexWrap: 'wrap' }}>
          <TextField select label="Template for" value={chosenType} onChange={e => setContentType(e.target.value)} sx={{ minWidth: 180 }}>
            {contentTypes.data!.map(ct => <MenuItem key={ct.uid} value={ct.uid}>{ct.title}</MenuItem>)}
          </TextField>
          <TextField label="New template" value={name} onChange={e => setName(e.target.value)} placeholder="Name" required />
          <Button type="submit" variant="contained" disabled={!name.trim()}>Create</Button>
          <Button component="label" variant="outlined">
            Upload Word template
            {uploadInput('docx', '.docx')}
          </Button>
          <Button component="label" variant="outlined">
            Upload Markdown template
            {uploadInput('markdown', '.md,.markdown,text/markdown,text/plain')}
          </Button>
          <Link variant="body2" href={`/api/projects/${projectId}/templates/starter?contentType=${chosenType}`} download>
            Starter Word file
          </Link>
          <Link variant="body2" href={`/api/projects/${projectId}/templates/starter?contentType=${chosenType}&format=md`} download>
            Starter Markdown file
          </Link>
          <Box sx={{ flexBasis: '100%' }} role={error ? 'alert' : undefined}>
            <ErrorText>{error}</ErrorText>
            {problems.length > 0 && (
              <Typography component="ul" variant="body2" color="error" sx={{ mt: 0.5, mb: 0, pl: 2.5 }}>
                {problems.map(p => <li key={p}>{p}</li>)}
              </Typography>
            )}
          </Box>
        </Stack>
      )}
    </Card>
  );
}

// Ready-made content types (with their templates) and global fields: the built-in
// ones (BOSS) and the team library.
function Blueprints({ projectId, can }: { projectId: string; can: (p: string) => boolean }) {
  const navigate = useNavigate();
  const blueprints = useApi<BlueprintSummary[]>(`/projects/${projectId}/blueprints`);
  const contentTypes = useApi<SchemaSummary[]>(`/projects/${projectId}/content-types`);
  const globalFields = useApi<SchemaSummary[]>(`/projects/${projectId}/global-fields`);
  const [error, setError] = useState('');

  async function install(b: BlueprintSummary) {
    setError('');
    try {
      const { uid } = await api<{ uid: string }>(`/projects/${projectId}/blueprints/${b.id}`, 'POST', {});
      navigate(`/projects/${projectId}/${b.kind === 'content_type' ? 'content-types' : 'global-fields'}/${uid}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const allowed = (b: BlueprintSummary) => (b.kind === 'content_type' ? can('content_types.manage') && can('templates.manage') : can('global_fields.manage'));
  const shown = blueprints.data?.filter(allowed);
  return (
    <Card title="Blueprints">
      <ErrorText>{error || blueprints.error}</ErrorText>
      {shown?.length === 0 && <Muted>Nothing to add yet. Team admins can save content types and global fields to the team library from the content model.</Muted>}
      <List disablePadding>
        {shown?.map(b => {
          const installed = (b.kind === 'content_type' ? contentTypes : globalFields).data?.some(s => s.uid === b.uid);
          return (
            <ListItem key={b.id} divider disableGutters sx={row}>
              <Box>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                  <Typography component="span" sx={{ fontWeight: 500 }}>{b.title}</Typography>
                  <Chip size="small" label={`${b.source === 'team' ? `Team library · v${b.version}` : 'Built-in'} · ${b.kind === 'content_type' ? 'content type' : 'global field'}`} />
                </Stack>
                {b.description && <Typography variant="body2" color="text.secondary">{b.description}</Typography>}
              </Box>
              {installed
                ? <Typography variant="body2" color="text.secondary">Added</Typography>
                : <Button variant="outlined" aria-label={`Add ${b.title} to project`} onClick={() => void install(b)} sx={{ flexShrink: 0 }}>Add to project</Button>}
            </ListItem>
          );
        })}
      </List>
    </Card>
  );
}

function TaxonomyList({ projectId, canCreate }: { projectId: string; canCreate: boolean }) {
  const navigate = useNavigate();
  const list = useApi<Taxonomy[]>(`/projects/${projectId}/taxonomies`);
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  async function handleCreate(e: SubmitEvent) {
    e.preventDefault();
    setError('');
    try {
      const created = await api<{ uid: string }>(`/projects/${projectId}/taxonomies`, 'POST', { name });
      navigate(`/projects/${projectId}/taxonomies/${created.uid}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Card title="Taxonomies">
      {list.loading && <Loading />}
      <ErrorText>{list.error}</ErrorText>
      {list.data?.length === 0 && (
        <Muted>No taxonomies yet. A taxonomy is a shared hierarchy of terms (categories, tags, topics…) that content types can reference through taxonomy fields.</Muted>
      )}
      <List disablePadding>
        {list.data?.map(t => (
          <ListItem key={t.uid} divider disableGutters sx={row}>
            <Box>
              <Link component={RouterLink} to={`/projects/${projectId}/taxonomies/${t.uid}`} underline="hover" sx={{ fontWeight: 600 }}>{t.name}</Link>
              <Typography component="code" variant="caption" color="text.secondary" sx={{ ml: 1, px: 0.75, py: 0.15, borderRadius: 1, bgcolor: 'action.hover', fontFamily: 'monospace' }}>{t.uid}</Typography>
              {t.description && <Typography variant="body2" color="text.secondary">{t.description}</Typography>}
            </Box>
            <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
              {t.termCount} term{t.termCount === 1 ? '' : 's'} · v{t.version}
            </Typography>
          </ListItem>
        ))}
      </List>
      {canCreate && (
        <Stack component="form" onSubmit={e => void handleCreate(e)} direction="row" spacing={2} sx={formBelow}>
          <TextField label="New taxonomy" value={name} onChange={e => setName(e.target.value)} placeholder="Name" required />
          <Button type="submit" variant="contained" disabled={!name.trim()}>Create</Button>
          <ErrorText>{error}</ErrorText>
        </Stack>
      )}
    </Card>
  );
}

function SchemaList({ projectId, endpoint, title, empty, canCreate }: {
  projectId: string;
  endpoint: 'content-types' | 'global-fields' | 'reusable-blocks' | 'block-groups';
  title: string;
  empty: string;
  canCreate: boolean;
}) {
  const navigate = useNavigate();
  // Block groups count options (block types), and may belong to one content type.
  const list = useApi<(SchemaSummary & { blockCount?: number; contentType?: string | null })[]>(`/projects/${projectId}/${endpoint}`);
  const types = useApi<SchemaSummary[]>(endpoint === 'block-groups' ? `/projects/${projectId}/content-types` : null);
  const typeTitle = (uid: string) => types.data?.find(ct => ct.uid === uid)?.title ?? uid;
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  async function handleCreate(e: SubmitEvent) {
    e.preventDefault();
    setError('');
    try {
      const created = await api<{ uid: string }>(`/projects/${projectId}/${endpoint}`, 'POST', { title: name });
      navigate(`/projects/${projectId}/${endpoint}/${created.uid}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Card title={title}>
      {list.loading && <Loading />}
      <ErrorText>{list.error}</ErrorText>
      {list.data?.length === 0 && <Muted>{empty}</Muted>}
      <List disablePadding>
        {list.data?.map(s => (
          <ListItem key={s.uid} divider disableGutters sx={row}>
            <Box>
              <Link component={RouterLink} to={`/projects/${projectId}/${endpoint}/${s.uid}`} underline="hover" sx={{ fontWeight: 600 }}>{s.title}</Link>
              <Typography component="code" variant="caption" color="text.secondary" sx={{ ml: 1, px: 0.75, py: 0.15, borderRadius: 1, bgcolor: 'action.hover', fontFamily: 'monospace' }}>{s.uid}</Typography>
              {s.singleton && <Chip size="small" variant="outlined" color="primary" label="Singleton" sx={{ ml: 1 }} />}
              {s.contentType !== undefined && <Chip size="small" variant="outlined" label={s.contentType ? `Only ${typeTitle(s.contentType)}` : 'Every content type'} sx={{ ml: 1 }} />}
              {s.description && <Typography variant="body2" color="text.secondary">{s.description}</Typography>}
            </Box>
            <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
              {s.blockCount !== undefined ? `${s.blockCount} option${s.blockCount === 1 ? '' : 's'}` : `${s.fieldCount} field${s.fieldCount === 1 ? '' : 's'}`}
              {s.entryCount !== undefined && ` · ${s.entryCount} entr${s.entryCount === 1 ? 'y' : 'ies'}`} · v{s.version}
            </Typography>
          </ListItem>
        ))}
      </List>
      {canCreate && (
        <Stack component="form" onSubmit={e => void handleCreate(e)} direction="row" spacing={2} sx={formBelow}>
          <TextField label={`New ${{ 'content-types': 'content type', 'global-fields': 'global field', 'reusable-blocks': 'reusable block', 'block-groups': 'block group' }[endpoint]}`} value={name} onChange={e => setName(e.target.value)} placeholder="Name" required />
          <Button type="submit" variant="contained" disabled={!name.trim()}>Create</Button>
          <ErrorText>{error}</ErrorText>
        </Stack>
      )}
    </Card>
  );
}
