import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useLeaveGuard } from '../../utils/useLeaveGuard';
import {
  BLOCK_GROUP_FIELD,
  buildEntryValidator,
  entryErrors,
  formSteps,
  isTeamAdmin,
  initialValues,
  normalizeFormLayout,
  resolveSchema,
  reusableBlockType,
  toUid,
  urlPatternProblem,
  validateBlockGroup,
  validateFormLayout,
  validateReusableBlock,
  validateSchema,
  validateSection,
  validateTitleField,
  type BlockDef,
  type BlocksField,
  type EntryValues,
  type FieldMove,
  type FieldDef,
  type FieldType,
  type FormLayout,
  type GlobalFieldMap,
  type SchemaChange,
  type SchemaIssue,
} from '@opencms/shared';
import { AppShell } from '../../components/AppShell';
import { FormRenderer } from '../../components/form/FormRenderer';
import { TaxonomyContext } from '../../components/form/taxonomyContext';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Drawer from '@mui/material/Drawer';
import IconButton from '@mui/material/IconButton';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemButton from '@mui/material/ListItemButton';
import MenuIcon from '@mui/icons-material/Menu';
import MenuOpenIcon from '@mui/icons-material/MenuOpen';
import type { Theme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Card, CheckboxField, Dialog, ErrorText, Loading, Muted } from '../../components/ui';
import type { BlockGroup, BreakingChangesDetails, ContentType, GlobalField, InvalidSchemaDetails, LibraryItem, ProjectAccess, ReusableBlock, SchemaSummary, SchemaVersion, Taxonomy, Team, TeamSection } from '../../types/api';
import { ApiError, api, errorCode, errorMessage } from '../../utils/api';
import { isUnder, stepPaths } from '../../utils/entrySteps';
import { useFieldClipboard } from '../../utils/fieldClipboard';
import {
  allUidChains, appendField, canMoveTo, dropMovesUnder, getField, inBlockGroup, inReusableBlock, issueTarget, moveField, moveFieldTo, pasteField, pasteProblem, pathKey, placeChoices, placeField, recordMove,
  removeField, renameInMoves, siblingsAt, uidChain, uniqueUid, updateField,
  type FieldPath,
} from '../../utils/schemaTree';
import { stickyEditorBarSx, stickyEditorBodySx, stickyEditorShellSx } from '../../utils/stickyLayout';
import { useApi } from '../../utils/useApi';
import { BlockGroupSettings } from './BlockGroupSettings';
import { BlockGroupUpdates } from './BlockGroupUpdates';
import { FieldSettings } from './FieldSettings';
import { FieldTree } from './FieldTree';
import { FormStepsEditor } from './FormStepsEditor';
import { ReusableBlockUpdates } from './ReusableBlockUpdates';
import { TemplateFieldsOption } from './TemplateFieldsOption';

type Kind = 'content-type' | 'global-field' | 'section' | 'reusable-block' | 'block-group';
// A section's `fields` are its schema here; its titleField is optional. A block group's
// options are the block types of one blocks field here; contentType: the one that owns it.
type Doc =
  | ContentType
  | (GlobalField & { titleField?: undefined; formLayout?: undefined })
  | { uid: string; title: string; description: string; titleField?: string; schema: FieldDef[]; version: number; formLayout?: undefined; usedBy?: { uid: string; title: string }[]; contentType?: string | null };

const ENDPOINT: Record<'content-type' | 'global-field', string> = { 'content-type': 'content-types', 'global-field': 'global-fields' };
const KIND_LABEL: Record<Kind, string> = { 'content-type': 'Content type', 'global-field': 'Global field', section: 'Team section', 'reusable-block': 'Reusable block', 'block-group': 'Block group' };

const sectionDoc = (s: TeamSection): Doc => ({
  uid: s.uid, title: s.title, description: s.description, schema: s.fields, version: s.version,
  ...(s.titleField && { titleField: s.titleField }),
  ...(s.usedBy && { usedBy: s.usedBy.map(u => ({ uid: u.uid, title: `${u.projectName} › ${u.title}` })) }),
});

// A reusable block's `fields` are its schema here; its titleField is optional.
const blockDoc = (b: ReusableBlock): Doc => ({
  uid: b.uid, title: b.title, description: b.description, schema: b.fields, version: b.version,
  ...(b.titleField && { titleField: b.titleField }),
});

// A block group's options as the block types of one blocks field, as the builder edits them.
const groupDoc = (g: BlockGroup): Doc => ({
  uid: g.uid, title: g.title, description: g.description, version: g.version, contentType: g.contentType,
  schema: [{ uid: BLOCK_GROUP_FIELD, displayName: 'Block options', type: 'blocks', blocks: g.blocks }],
});
const groupBlocks = (schema: FieldDef[]) => (schema[0] as BlocksField | undefined)?.blocks ?? [];

// Loads the document, the project's global fields and the caller's permissions,
// then hands off to Builder (re-mounted whenever a new version is loaded).
export function SchemaBuilderPage({ kind }: { kind: 'content-type' | 'global-field' }) {
  const { projectId, uid } = useParams<{ projectId: string; uid: string }>();
  const base = `/projects/${projectId}`;
  const doc = useApi<Doc>(`${base}/${ENDPOINT[kind]}/${uid}`);
  const globals = useApi<GlobalField[]>(`${base}/global-fields`);
  const access = useApi<ProjectAccess>(`${base}/me`);
  const contentTypes = useApi<SchemaSummary[]>(`${base}/content-types`);
  const taxonomies = useApi<Taxonomy[]>(`${base}/taxonomies`);
  // What a blocks field that uses the team's sections gets, and the reusable blocks it can offer (content types only).
  const sections = useApi<BlockDef[]>(kind === 'content-type' ? `${base}/sections` : null);
  const reusable = useApi<ReusableBlock[]>(kind === 'content-type' ? `${base}/reusable-blocks` : null);
  const groups = useApi<BlockGroup[]>(kind === 'content-type' ? `${base}/block-groups` : null);

  const back = { label: 'Content model', to: `/projects/${projectId}?tab=model` };
  // Full width (as is a team section's): the fields and the preview, side by side, each get room.
  if (doc.loading || globals.loading || access.loading || contentTypes.loading || taxonomies.loading || sections.loading || reusable.loading || (groups.loading && !groups.data)) return <AppShell breadcrumbs={[back]} fullWidth><Loading /></AppShell>;
  if (!doc.data || !globals.data || !access.data || !contentTypes.data) {
    return <AppShell breadcrumbs={[back]} fullWidth><ErrorText>{doc.error || globals.error || access.error || contentTypes.error || `${KIND_LABEL[kind]} not found`}</ErrorText></AppShell>;
  }

  const permission = kind === 'content-type' ? 'content_types.manage' : 'global_fields.manage';
  return (
    <AppShell breadcrumbs={[back]} fullWidth lockedViewport>
      <Builder
        key={doc.data.version}
        kind={kind}
        docPath={`${base}/${ENDPOINT[kind]}/${uid}`}
        afterDelete={`/projects/${projectId}?tab=model`}
        projectId={projectId!}
        saved={doc.data}
        globalFields={globals.data.filter(g => g.uid !== uid)}
        contentTypes={contentTypes.data.map(ct => ({ uid: ct.uid, title: ct.title }))}
        taxonomies={taxonomies.data ?? []}
        librarySections={sections.data ?? null}
        reusableBlocks={reusable.data ?? []}
        // A content type's blocks fields may use the project's groups and its own.
        blockGroups={(groups.data ?? []).filter(g => !g.contentType || g.contentType === uid)}
        onGroupsChanged={groups.reload}
        canManageGroups={access.data.permissions.includes('reusable_blocks.manage')}
        canEdit={access.data.permissions.includes(permission)}
        canShare={access.data.isTeamAdmin}
        onSaved={d => doc.setData(d)}
        onReload={doc.reload}
      />
    </AppShell>
  );
}

// One of the project's reusable blocks: the same builder, for its fields, and the content
// types using it, to update to its latest version.
export function ReusableBlockBuilderPage() {
  const { projectId, uid } = useParams<{ projectId: string; uid: string }>();
  const base = `/projects/${projectId}`;
  const block = useApi<ReusableBlock>(`${base}/reusable-blocks/${uid}`, { onlyThisPath: true });
  const access = useApi<ProjectAccess>(`${base}/me`);
  const contentTypes = useApi<SchemaSummary[]>(`${base}/content-types`);
  const taxonomies = useApi<Taxonomy[]>(`${base}/taxonomies`);

  const back = { label: 'Content model', to: `/projects/${projectId}?tab=model` };
  // Only the first load replaces the page: reloads after a save or an update keep it, and the update's message, in place.
  if ((block.loading && !block.data) || access.loading || contentTypes.loading || taxonomies.loading) return <AppShell breadcrumbs={[back]} fullWidth><Loading /></AppShell>;
  if (!block.data || !access.data || !contentTypes.data) {
    return <AppShell breadcrumbs={[back]} fullWidth><ErrorText>{block.error || access.error || contentTypes.error || 'Reusable block not found'}</ErrorText></AppShell>;
  }

  return (
    <AppShell breadcrumbs={[back]} fullWidth lockedViewport>
      <Builder
        key={block.data.version}
        kind="reusable-block"
        docPath={`${base}/reusable-blocks/${uid}`}
        afterDelete={`/projects/${projectId}?tab=model`}
        projectId={projectId!}
        saved={blockDoc(block.data)}
        globalFields={[]}
        contentTypes={contentTypes.data.map(ct => ({ uid: ct.uid, title: ct.title }))}
        taxonomies={taxonomies.data ?? []}
        librarySections={null}
        canEdit={access.data.permissions.includes('reusable_blocks.manage')}
        canShare={false}
        onSaved={() => block.reload()}
        onReload={block.reload}
        after={(
          <ReusableBlockUpdates
            key={block.data.version}
            path={`${base}/reusable-blocks/${uid}`}
            block={block.data}
            canApply={access.data.permissions.includes('content_types.manage')}
            onApplied={block.reload}
          />
        )}
      />
    </AppShell>
  );
}

// One of the project's block groups: the same builder, for its options (the block types of
// one blocks field), and the fields using it, to review and update to its latest version.
export function BlockGroupBuilderPage() {
  const { projectId, uid } = useParams<{ projectId: string; uid: string }>();
  const base = `/projects/${projectId}`;
  const group = useApi<BlockGroup>(`${base}/block-groups/${uid}`, { onlyThisPath: true });
  const access = useApi<ProjectAccess>(`${base}/me`);
  const contentTypes = useApi<SchemaSummary[]>(`${base}/content-types`);
  const globals = useApi<GlobalField[]>(`${base}/global-fields`);
  const reusable = useApi<ReusableBlock[]>(`${base}/reusable-blocks`);
  const taxonomies = useApi<Taxonomy[]>(`${base}/taxonomies`);

  const back = { label: 'Content model', to: `/projects/${projectId}?tab=model` };
  // Only the first load replaces the page: reloads after a save or an update keep it, and the update's message, in place.
  if ((group.loading && !group.data) || access.loading || contentTypes.loading || globals.loading || reusable.loading || taxonomies.loading) return <AppShell breadcrumbs={[back]} fullWidth><Loading /></AppShell>;
  if (!group.data || !access.data || !contentTypes.data || !globals.data) {
    return <AppShell breadcrumbs={[back]} fullWidth><ErrorText>{group.error || access.error || contentTypes.error || globals.error || 'Block group not found'}</ErrorText></AppShell>;
  }

  return (
    <AppShell breadcrumbs={[back]} fullWidth lockedViewport>
      <Builder
        key={group.data.version}
        kind="block-group"
        docPath={`${base}/block-groups/${uid}`}
        afterDelete={`/projects/${projectId}?tab=model`}
        projectId={projectId!}
        saved={groupDoc(group.data)}
        globalFields={globals.data}
        contentTypes={contentTypes.data.map(ct => ({ uid: ct.uid, title: ct.title }))}
        taxonomies={taxonomies.data ?? []}
        librarySections={null}
        reusableBlocks={reusable.data ?? []}
        canEdit={access.data.permissions.includes('reusable_blocks.manage')}
        canShare={false}
        onSaved={() => group.reload()}
        onReload={group.reload}
        after={(
          <>
            <BlockGroupUpdates
              key={group.data.version}
              path={`${base}/block-groups/${uid}`}
              group={group.data}
              canApply={access.data.permissions.includes('content_types.manage')}
              onApplied={group.reload}
            />
            {group.data.versions && (
              <Card title="Versions">
                <List dense disablePadding>
                  {group.data.versions.map(v => (
                    <ListItem key={v.version} divider disableGutters sx={{ justifyContent: 'space-between', gap: 2 }}>
                      <Typography variant="body2" component="span"><strong>v{v.version}</strong> {v.blocks.join(', ')}</Typography>
                      <Typography variant="body2" component="time" color="text.secondary" dateTime={v.createdAt}>{new Date(v.createdAt).toLocaleString()}</Typography>
                    </ListItem>
                  ))}
                </List>
              </Card>
            )}
          </>
        )}
      />
    </AppShell>
  );
}

// A section of a team's library: the same builder, for its fields. Team admins edit it.
export function SectionBuilderPage() {
  const { teamId, uid } = useParams<{ teamId: string; uid: string }>();
  const team = useApi<Team>(`/teams/${teamId}`);
  const section = useApi<TeamSection>(`/teams/${teamId}/sections/${uid}`);

  const back = { label: team.data?.name ?? 'Team', to: `/teams/${teamId}?tab=sections` };
  if (team.loading || section.loading) return <AppShell breadcrumbs={[back]} fullWidth><Loading /></AppShell>;
  if (!team.data || !section.data) return <AppShell breadcrumbs={[back]} fullWidth><ErrorText>{team.error || section.error || 'Team section not found'}</ErrorText></AppShell>;

  return (
    <AppShell breadcrumbs={[back]} fullWidth lockedViewport>
      <Builder
        key={section.data.version}
        kind="section"
        docPath={`/teams/${teamId}/sections/${uid}`}
        afterDelete={`/teams/${teamId}?tab=sections`}
        saved={sectionDoc(section.data)}
        globalFields={[]}
        contentTypes={[]}
        librarySections={null}
        canEdit={isTeamAdmin(team.data.myRole)}
        canShare={false}
        onSaved={() => section.reload()}
        onReload={section.reload}
      />
    </AppShell>
  );
}

interface Draft {
  title: string;
  description: string;
  titleField?: string;
  urlPattern?: string;       // content types only: preview/site URL pattern
  singleton?: boolean;       // content types only: at most one live entry
  schema: FieldDef[];
  formLayout?: FormLayout;   // content types only
  contentType?: string | null;   // block groups only: the content type that owns it (null: every one)
  // Saved fields moved to another group (or out of one) since the last save; the save takes
  // their values along in every entry (shared/fieldMoves.ts).
  moves?: FieldMove[];
}

const chainAt = (schema: FieldDef[], path: FieldPath) => uidChain(schema, path).split('/');

// A block type of a modular blocks field, starting with one text field.
function newBlockType(taken: string[]) {
  return { uid: uniqueUid('block', taken), displayName: 'Block', type: 'group' as const, fields: [{ uid: 'text', displayName: 'Text', type: 'text' as const }] };
}

// refTo: what a new reference field links to at first (the content type being edited).
function newField(type: FieldType, taken: string[], globalFields: GlobalField[], refTo: string[], taxonomies: Taxonomy[] = []): FieldDef {
  const label = {
    text: 'Text', multiline: 'Description', rich_text: 'Body', number: 'Number', boolean: 'Checkbox', date: 'Date', select: 'Choice', taxonomy: 'Category',
    reference: 'Link', asset: 'Image', table: 'Table', diagram: 'Diagram', group: 'Group', blocks: 'Sections', global_field: 'Global field',
    auto_id: 'ID', parent_id: 'Parent ID', child_ids: 'Child IDs',
  }[type];
  const base = { uid: uniqueUid(toUid(label), taken), displayName: label };
  switch (type) {
    // The Auto ID fields (shared/autoIds.ts): their usual uids, and an Auto ID's defaults.
    case 'auto_id': return { ...base, uid: uniqueUid('id', taken), type, options: { prefix: '', digits: 1, start: 1, recount: 'manual' } };
    case 'parent_id': return { ...base, uid: uniqueUid('parent', taken), type };
    case 'child_ids': return { ...base, uid: uniqueUid('children', taken), type };
    case 'select': return { ...base, type, options: { choices: [{ value: 'option_1', label: 'Option 1' }] } };
    case 'taxonomy': {
      const first = taxonomies[0];
      return { ...base, ...(first && { uid: uniqueUid(toUid(first.name), taken), displayName: first.name }), type, taxonomy: first?.uid ?? '' };
    }
    case 'reference': return { ...base, type, refTo };
    case 'asset': return { ...base, type, options: { kind: 'image' } };
    case 'blocks': return { ...base, type, blocks: [newBlockType([])] };
    case 'group': return { ...base, type, fields: [{ uid: 'text', displayName: 'Text', type: 'text' }] };
    case 'global_field': {
      const gf = globalFields[0];
      return { ...base, ...(gf && { uid: uniqueUid(toUid(gf.title), taken), displayName: gf.title }), type, globalFieldUid: gf?.uid ?? '' };
    }
    default: return { ...base, type };
  }
}

function Builder({ kind, docPath, afterDelete, projectId, saved, globalFields, contentTypes, taxonomies = [], librarySections, reusableBlocks = [], blockGroups = [], onGroupsChanged, canManageGroups = false, canEdit, canShare, onSaved, onReload, after }: {
  kind: Kind;
  docPath: string;                    // the API path of the content type, global field, reusable block or section
  afterDelete: string;                // where to go once it's deleted
  projectId?: string;                 // not for team sections
  saved: Doc;
  globalFields: GlobalField[];
  contentTypes: { uid: string; title: string }[];
  taxonomies?: Taxonomy[];            // the project's taxonomies, for taxonomy fields & preview
  librarySections: BlockDef[] | null; // the team's sections, for a content type's blocks fields
  reusableBlocks?: ReusableBlock[];   // the project's, for a content type's or block group's blocks fields
  blockGroups?: BlockGroup[];         // those a content type's blocks fields may use
  onGroupsChanged?: () => void;
  canManageGroups?: boolean;          // reusable_blocks.manage: save a field's options as a block group
  canEdit: boolean;
  canShare: boolean;                  // team admins save to the team library
  onSaved: (d: Doc) => void;
  onReload: () => void;
  after?: ReactNode;
}) {
  const navigate = useNavigate();
  const isContentType = kind === 'content-type';
  const isSection = kind === 'section';
  const isBlock = kind === 'reusable-block';
  const isGroup = kind === 'block-group';
  const initial: Draft = {
    title: saved.title, description: saved.description, titleField: saved.titleField, schema: saved.schema,
    ...(isContentType && { urlPattern: ('urlPattern' in saved ? saved.urlPattern : null) ?? '', singleton: ('singleton' in saved && saved.singleton === true) || false, formLayout: saved.formLayout ?? { steps: [] } }),
    ...(isGroup && { contentType: ('contentType' in saved ? saved.contentType : null) ?? null }),
    // Moves take their values along: in a content type's entries; for a global field or a
    // team section, in the entries of the content types using it.
    moves: [],
  };

  const [draft, setDraft] = useState<Draft>(initial);
  const [selected, setSelected] = useState<FieldPath | null>(saved.schema.length ? [0] : null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [serverIssues, setServerIssues] = useState<SchemaIssue[]>([]);
  const [breaking, setBreaking] = useState<BreakingChangesDetails | null>(null);
  const [removeFromTemplates, setRemoveFromTemplates] = useState(false);
  const [shared, setShared] = useState('');
  const { clip, copy } = useFieldClipboard();
  // What the last copy or paste did (error: why a paste can't go there).
  const [clipNotice, setClipNotice] = useState<{ text: string; error?: boolean } | null>(null);

  const globalMap: GlobalFieldMap = useMemo(
    () => Object.fromEntries(globalFields.map(g => [g.uid, { title: g.title, schema: g.schema }])),
    [globalFields],
  );
  const savedChains = useMemo(() => allUidChains(saved.schema), [saved.schema]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);

  // Same checks the server runs, live.
  const issues = useMemo(() => {
    if (isSection) return validateSection(draft.schema, draft.titleField).issues;
    if (isBlock) return validateReusableBlock(draft.schema, draft.titleField).issues;
    // Paths from the group's options, as the block types of the one blocks field here.
    if (isGroup) return validateBlockGroup(groupBlocks(draft.schema), { globalFields: globalMap }).issues.map(i => ({ ...i, path: i.path.length ? [0, 'blocks', ...i.path] : [] }));
    const result = validateSchema(draft.schema, isContentType ? { globalFields: globalMap } : { isGlobalField: true });
    if (result.schema && isContentType) return validateTitleField(result.schema, draft.titleField ?? '');
    return result.issues;
  }, [draft.schema, draft.titleField, globalMap, isContentType, isSection, isBlock, isGroup]);
  const allIssues = issues.length ? issues : serverIssues;
  const layoutIssues = useMemo(
    () => (draft.formLayout ? validateFormLayout(draft.formLayout, draft.schema).issues : []),
    [draft.formLayout, draft.schema],
  );
  const urlPatternError = isContentType ? urlPatternProblem(draft.urlPattern ?? '') : null;

  const issuesByField = useMemo(() => {
    const map = new Map<string, SchemaIssue[]>();
    for (const issue of allIssues) {
      const { fieldPath, rest } = issueTarget(issue.path);
      const key = pathKey(fieldPath);
      map.set(key, [...(map.get(key) ?? []), { path: rest, message: issue.message }]);
    }
    return map;
  }, [allIssues]);
  const issueCounts = useMemo(() => new Map([...issuesByField].map(([k, v]) => [k, v.length])), [issuesByField]);
  const generalIssues = issuesByField.get('') ?? [];

  const allowLeaving = useLeaveGuard(dirty);

  // Keeps the form steps in line with the fields: a renamed top-level field stays in
  // its step, a removed one leaves it, a new one joins the last step.
  const setSchema = (schema: FieldDef[], rename?: { from: string; to: string }) => {
    setDraft(d => {
      if (!d.formLayout) return { ...d, schema };
      const steps = rename
        ? d.formLayout.steps.map(s => ({ ...s, fields: s.fields.map(u => (u === rename.from ? rename.to : u)) }))
        : d.formLayout.steps;
      return { ...d, schema, formLayout: normalizeFormLayout({ steps }, schema) };
    });
    setServerIssues([]);
  };

  async function save(acknowledgeBreakingChanges = false) {
    setSaving(true);
    setError('');
    try {
      const common = { title: draft.title, description: draft.description, version: saved.version, ...(acknowledgeBreakingChanges && { acknowledgeBreakingChanges: true }) };
      // Offered (and ticked) only when removed fields with data are still in templates.
      const fromTemplates = acknowledgeBreakingChanges && removeFromTemplates && !!breaking?.templateFields?.some(f => f.entriesWithValue > 0);
      const updated = isGroup
        ? groupDoc(await api<BlockGroup>(docPath, 'PUT', {
          ...common, contentType: draft.contentType ?? null, blocks: groupBlocks(draft.schema),
          // Chains from the options: the blocks field here isn't part of them.
          ...(draft.moves?.length && { moves: draft.moves.map(m => ({ from: m.from.slice(1), to: m.to.slice(1) })) }),
        }))
        : isSection || isBlock
        ? (isSection ? sectionDoc : blockDoc)(await api<TeamSection & ReusableBlock>(docPath, 'PUT', {
          ...common, titleField: draft.titleField ?? null, fields: draft.schema, ...(draft.moves?.length && { moves: draft.moves }),
        }))
        : await api<Doc>(docPath, 'PUT', {
          ...common,
          ...(isContentType && { titleField: draft.titleField, urlPattern: draft.urlPattern?.trim() || null, singleton: !!draft.singleton }),
          schema: draft.schema,
          ...(draft.formLayout && { formLayout: draft.formLayout }),
          ...(draft.moves?.length && { moves: draft.moves }),
          ...(fromTemplates && { removeFromTemplates: true }),
        });
      setBreaking(null);
      onSaved(updated);
    } catch (err) {
      const code = errorCode(err);
      const details = err instanceof ApiError ? err.details : undefined;
      if (code === 'breaking_changes') {
        setBreaking(details as BreakingChangesDetails);
        setRemoveFromTemplates(false);
      }
      else if (code === 'invalid_sections') setError(errorMessage(err));
      else if (code === 'invalid_schema') setServerIssues((details as InvalidSchemaDetails).issues);
      else setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!confirm(`Delete "${saved.title}"? This can't be undone.`)) return;
    try {
      try {
        await api(docPath, 'DELETE');
      } catch (err) {
        // A section in use: pages of it in existing entries must then be removed.
        if (errorCode(err) !== 'breaking_changes') throw err;
        const affects = ((err as ApiError).details as BreakingChangesDetails).usedBy?.map(u => u.title).join(', ');
        if (!confirm(`Content types use this section (${affects}). Pages of it in their entries are kept in drafts, but must be removed before review or publishing. Delete it anyway?`)) return;
        await api(`${docPath}?acknowledgeBreakingChanges=true`, 'DELETE');
      }
      allowLeaving();
      navigate(afterDelete);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  // Copies the saved version (with a content type's templates and global fields) for
  // the team's other projects, replacing an earlier copy.
  async function saveToLibrary() {
    setError('');
    setShared('');
    try {
      const item = await api<LibraryItem>(`/projects/${projectId}/library`, 'POST', { kind: isContentType ? 'content_type' : 'global_field', uid: saved.uid });
      setShared(`Saved to the team library (version ${item.version}). The team's other projects can add it from their Blueprints.`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  // The title field is the first top-level field with that uid. Going by position
  // keeps a new field that briefly reuses the uid from being mistaken for it.
  const titleIndex = isContentType || isSection || isBlock ? draft.schema.findIndex(f => f.uid === draft.titleField) : -1;
  // Moves a field among its siblings (drag and drop, or "Place after") and keeps it selected.
  const place = (path: FieldPath, after: number) => {
    const placed = placeField(draft.schema, path, after);
    setSchema(placed.schema);
    setSelected(placed.path);
  };
  // Into another list: a group (dragged there, or picked in "Place after"), or out of one.
  const moveTo = (path: FieldPath, parentPath: FieldPath, after: number) => {
    const moved = moveFieldTo(draft.schema, path, parentPath, after, titleIndex);
    const [from, to] = [chainAt(draft.schema, path), chainAt(moved.schema, moved.path)];
    setSchema(moved.schema);
    if (draft.moves && from.join('/') !== to.join('/')) setDraft(d => ({ ...d, moves: recordMove(d.moves ?? [], savedChains, from, to) }));
    setSelected(moved.path);
  };

  // Copy and paste, also between schemas (utils/fieldClipboard.ts).
  const copyField = (path: FieldPath) => {
    const field = getField(draft.schema, path);
    if (!field) return;
    copy({ field, blockType: path.length > 1 && getField(draft.schema, path.slice(0, -1))?.type === 'blocks' });
    setClipNotice({ text: `Copied “${field.displayName || field.uid}”. Paste it here, or in another content type, global field or team section.` });
  };
  const pasteAt = (parentPath: FieldPath, after?: number) => {
    if (!clip) return;
    const problem = pasteProblem(draft.schema, clip.field, parentPath, kind);
    if (problem) {
      setClipNotice({ text: `Can’t paste “${clip.field.displayName || clip.field.uid}” there: ${problem}.`, error: true });
      return;
    }
    const pasted = pasteField(draft.schema, clip.field, parentPath, kind, after);
    setSchema(pasted.schema);
    // A top-level field pasted after another joins that one's form step (not the last).
    const before = parentPath.length === 0 && after !== undefined ? draft.schema[after]?.uid : undefined;
    if (before) {
      const uid = pasted.schema[pasted.path[0]!]!.uid;
      setDraft(d => d.formLayout ? {
        ...d,
        formLayout: { steps: d.formLayout.steps.map(s => ({ ...s, fields: s.fields.flatMap(u => (u === uid ? [] : u === before ? [u, uid] : [u])) })) },
      } : d);
    }
    setSelected(pasted.path);
    setClipNotice({ text: `Pasted “${getField(pasted.schema, pasted.path)?.displayName}”.` });
  };
  // Ctrl+V: just after the selected field; a block type preferably into a selected blocks
  // field; else into a selected group, else at the end of the top level. The first place
  // it can go; if none, the first one says why not.
  const pasteHere = () => {
    if (!clip) return;
    const field = selected && getField(draft.schema, selected);
    const after = selected && { parentPath: selected.slice(0, -1), after: selected[selected.length - 1] };
    const inside = selected && (field?.type === 'group' || field?.type === 'blocks') && { parentPath: selected, after: undefined };
    const places = (clip.blockType ? [inside, after] : [after, inside]).filter(p => !!p);
    places.push({ parentPath: [], after: undefined });
    const place = places.find(p => !pasteProblem(draft.schema, clip.field, p.parentPath, kind)) ?? places[0]!;
    pasteAt(place.parentPath, place.after);
  };

  const selectedField = selected ? getField(draft.schema, selected) : undefined;
  const selectedIsBlockType = !!selected && selected.length > 1 && getField(draft.schema, selected.slice(0, -1))?.type === 'blocks';
  const selectedSource = selectedIsBlockType ? (selectedField as BlockDef | undefined)?.source : undefined;
  const sourceDef = selectedSource && reusableBlocks.find(b => b.uid === selectedSource.uid);
  const isTitlePath = (path: FieldPath) => path.length === 1 && path[0] === titleIndex;
  const titleCandidates = draft.schema.filter(f => f.type === 'text' && !f.multiple);

  return (
    <Box sx={stickyEditorShellSx}>
      <Stack direction="row" spacing={2} useFlexGap sx={{ ...stickyEditorBarSx, alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <Box>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
            <Typography variant="h4" component="h1">{draft.title || saved.title}</Typography>
            <Chip size="small" color="primary" variant="outlined" label={KIND_LABEL[kind]} />
            {isContentType && draft.singleton && <Chip size="small" color="primary" label="Singleton" />}
            <Chip size="small" label={`v${saved.version}`} />
            {dirty && <Chip size="small" color="warning" label="Unsaved changes" />}
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>uid <Box component="code" sx={{ fontFamily: 'monospace' }}>{saved.uid}</Box></Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          {canShare && (
            <Button variant="outlined" disabled={dirty || saving} title={dirty ? 'Save your changes first' : undefined} onClick={() => void saveToLibrary()}>
              Save to team library
            </Button>
          )}
          {canEdit && (
            <>
              <Button variant="outlined" color="error" onClick={remove}>Delete</Button>
              <Button variant="outlined" disabled={!dirty || saving} onClick={() => { setDraft(initial); setServerIssues([]); }}>Discard</Button>
              <Button variant="contained" disabled={!dirty || saving || issues.length > 0 || layoutIssues.length > 0 || !!urlPatternError} onClick={() => save()}>{saving ? 'Saving…' : 'Save'}</Button>
            </>
          )}
        </Stack>
      </Stack>
      <Box sx={stickyEditorBodySx}>
      <Stack spacing={3}>
      {shared && <Typography role="status" variant="body2" color="success.main">{shared}</Typography>}

      {error && (
        <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
          <ErrorText>{error}</ErrorText>
          {error.includes('changed by someone else') && <Button variant="outlined" onClick={onReload}>Reload</Button>}
        </Stack>
      )}
      {!canEdit && <Muted>You can view this schema but not change it.</Muted>}
      {isSection && <Muted>Writers add pages of this section to flexible documents in all the team’s projects. Each page starts on a new page when exported.</Muted>}
      {isBlock && <Muted>Modular blocks fields of the project’s content types offer this block. Saving makes a new version; content types keep theirs until you update them below.</Muted>}
      {isGroup && <Muted>Modular blocks fields that use this group offer these options, plus any of their own. Saving makes a new version; fields keep theirs until you review and update them below.</Muted>}
      {!isBlock && 'usedBy' in saved && saved.usedBy && saved.usedBy.length > 0 && (
        <Muted>Used by: {saved.usedBy.map(u => u.title).join(', ')}. Changes here update those content types too.</Muted>
      )}

      <Card title="Details">
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' } }}>
          <TextField label="Title" value={draft.title} disabled={!canEdit} onChange={e => setDraft(d => ({ ...d, title: e.target.value }))} />
          {isContentType && (
            <TextField select label="Title field (the entry's display name)" value={draft.titleField ?? ''} disabled={!canEdit} onChange={e => setDraft(d => ({ ...d, titleField: e.target.value }))}>
              {!titleCandidates.some(f => f.uid === draft.titleField) && <MenuItem value={draft.titleField ?? ''}>{draft.titleField} (not a single-line text field)</MenuItem>}
              {titleCandidates.map((f, i) => <MenuItem key={`${i}:${f.uid}`} value={f.uid}>{f.displayName}</MenuItem>)}
            </TextField>
          )}
          {(isSection || isBlock) && (
            <TextField select label={isSection ? 'Page title field (names each page)' : 'Title field (names each block)'} value={draft.titleField ?? ''} disabled={!canEdit}
              onChange={e => setDraft(d => ({ ...d, titleField: e.target.value || undefined }))}
              slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
              <MenuItem value="">{isSection ? 'None: pages are named after the section' : 'None: blocks are named after their block type'}</MenuItem>
              {draft.titleField && !titleCandidates.some(f => f.uid === draft.titleField) && <MenuItem value={draft.titleField}>{draft.titleField} (not a single-line text field)</MenuItem>}
              {titleCandidates.map((f, i) => <MenuItem key={`${i}:${f.uid}`} value={f.uid}>{f.displayName}</MenuItem>)}
            </TextField>
          )}
          {isGroup && (
            <TextField select label="Who can use it" value={draft.contentType ?? ''} disabled={!canEdit}
              onChange={e => setDraft(d => ({ ...d, contentType: e.target.value || null }))}
              slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
              <MenuItem value="">Every content type in the project</MenuItem>
              {contentTypes.map(ct => <MenuItem key={ct.uid} value={ct.uid}>Only {ct.title}</MenuItem>)}
            </TextField>
          )}
          <TextField label="Description" value={draft.description} disabled={!canEdit} onChange={e => setDraft(d => ({ ...d, description: e.target.value }))} sx={{ gridColumn: { sm: '1 / -1' } }} />
          {isContentType && (
            <>
              <TextField
                label="Preview URL pattern (optional)"
                value={draft.urlPattern ?? ''}
                disabled={!canEdit}
                placeholder="/articles/{{slug}}"
                error={!!urlPatternError}
                helperText={urlPatternError ?? 'Path on an environment’s Site URL for “Open on site” and Frontend preview. Supports {{field}}, {{$id}}, {{$uid}}, {{$locale}}.'}
                onChange={e => setDraft(d => ({ ...d, urlPattern: e.target.value }))}
                sx={{ gridColumn: { sm: '1 / -1' } }}
              />
              <Stack spacing={0.25} sx={{ gridColumn: { sm: '1 / -1' } }}>
                <CheckboxField
                  label="Singleton (one entry only)"
                  checked={!!draft.singleton}
                  disabled={!canEdit}
                  onChange={e => setDraft(d => ({ ...d, singleton: e.target.checked }))}
                />
                <Muted>For content that exists once, such as Site Settings or Homepage. Opens directly into its single entry and exposes a singleton endpoint in the Delivery API.</Muted>
              </Stack>
            </>
          )}
        </Box>
      </Card>

      <Box sx={{ display: 'grid', gap: 3, alignItems: 'start', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'repeat(2, minmax(0, 1fr))' } }}>
        <Stack spacing={3}>
          <Card title="Fields">
            {generalIssues.map((i, n) => <ErrorText key={n}>{i.message}</ErrorText>)}
            <FieldTree
              schema={draft.schema}
              selected={selected}
              onSelect={setSelected}
              onMove={(path, delta) => {
                const moved = moveField(draft.schema, path, delta);
                setSchema(moved.schema);
                setSelected(moved.path);
              }}
              onPlace={place}
              canMoveTo={(from, parentPath) => canMoveTo(draft.schema, from, parentPath, titleIndex)}
              onMoveTo={moveTo}
              onRemove={path => {
                const chain = chainAt(draft.schema, path);
                setSchema(removeField(draft.schema, path));
                if (draft.moves) setDraft(d => ({ ...d, moves: dropMovesUnder(d.moves ?? [], chain) }));
                setSelected(null);
              }}
              onAdd={(parentPath, type) => {
                const taken = (parentPath.length ? siblingsAt(draft.schema, [...parentPath, 0]) : draft.schema).map(f => f.uid);
                const refTo = isContentType ? [saved.uid] : contentTypes.slice(0, 1).map(ct => ct.uid);
                if (isSection && type === 'reference') return;
                // Under a blocks field, what's added is a block type.
                const field = getField(draft.schema, parentPath)?.type === 'blocks' && parentPath.length
                  ? newBlockType(taken)
                  : newField(type, taken, globalFields, refTo, taxonomies);
                // Text a reader sees is usually translated: new top-level text fields start translatable.
                const localized = !isSection && !isBlock && !isGroup && parentPath.length === 0 && (type === 'text' || type === 'multiline' || type === 'rich_text');
                const added = appendField(draft.schema, parentPath, localized ? { ...field, localized: true } : field);
                setSchema(added.schema);
                setSelected(added.path);
              }}
              clip={clip}
              onCopy={copyField}
              onPaste={parentPath => pasteAt(parentPath)}
              onPasteHere={pasteHere}
              issueCounts={issueCounts}
              titleIndex={titleIndex}
              canEdit={canEdit}
              allowGlobalFields={isContentType || isGroup}
              allowIdFields={isContentType}
              allowReferences={!isSection}
              reusableBlocks={isContentType || isGroup ? reusableBlocks : undefined}
              fixedTop={isGroup}
              onAddReusable={(parentPath, uid) => {
                const def = reusableBlocks.find(b => b.uid === uid);
                if (!def) return;
                const taken = (getField(draft.schema, parentPath) as { blocks?: BlockDef[] } | undefined)?.blocks?.map(b => b.uid) ?? [];
                const block = reusableBlockType(def, def.version, { fields: def.fields, ...(def.titleField && { titleField: def.titleField }) }, taken);
                const added = appendField(draft.schema, parentPath, block as FieldDef);
                setSchema(added.schema);
                setSelected(added.path);
              }}
            />
            {clipNotice && (
              <Typography role="status" variant="body2" color={clipNotice.error ? 'error' : 'text.secondary'} sx={{ mt: 1.5 }}>{clipNotice.text}</Typography>
            )}
          </Card>

          {isGroup && selected?.length === 1 && <Muted>The group’s options are listed under Block options: select one to change it, or add one.</Muted>}
          {selected && selectedField && !(isGroup && selected.length === 1) && (
            <Card title={`${selectedIsBlockType ? 'Block type' : 'Field'}: ${selectedField.displayName || 'Unnamed'}`}>
              <FieldSettings
                key={pathKey(selected)}
                field={selectedField}
                siblings={siblingsAt(draft.schema, selected)}
                placement={{
                  ...placeChoices(draft.schema, selected, titleIndex),
                  onChoose: c => moveTo(selected, c.parentPath, c.after),
                }}
                // Saved fields keep their uid, but a uid with a problem (e.g. a new field that
                // collides with a saved one) must stay editable so it can be fixed.
                uidLocked={
                  savedChains.has(uidChain(draft.schema, selected)) &&
                  !(issuesByField.get(pathKey(selected)) ?? []).some(i => i.path[0] === 'uid')
                }
                isTitleField={isTitlePath(selected)}
                isBlockType={selectedIsBlockType}
                isTopLevel={selected.length === 1 && !isSection && !isBlock}
                canBeUnique={isContentType && selected.length === 1}
                librarySections={isContentType && selected.length === 1 ? librarySections : null}
                issues={issuesByField.get(pathKey(selected)) ?? []}
                globalFields={globalFields}
                contentTypes={contentTypes}
                taxonomies={taxonomies}
                canEdit={canEdit && !inReusableBlock(draft.schema, selected) && !inBlockGroup(draft.schema, selected)}
                inReusableBlock={inReusableBlock(draft.schema, selected)}
                reusable={selectedSource && {
                  title: sourceDef?.title ?? selectedSource.uid,
                  latest: sourceDef?.version ?? selectedSource.version,
                  onUpgrade: () => {
                    const def = sourceDef;
                    if (!def) return;
                    // The server moves the values of fields the versions in between moved.
                    setSchema(updateField(draft.schema, selected, f => {
                      const next = { ...f, fields: def.fields, source: { uid: def.uid, version: def.version } } as BlockDef;
                      if (def.titleField) next.titleField = def.titleField;
                      else delete next.titleField;
                      return next as FieldDef;
                    }));
                  },
                }}
                onChange={f => {
                  // Keep the title field pointing at the same field if its uid changes.
                  if (isTitlePath(selected) && f.uid !== selectedField.uid) {
                    setDraft(d => ({ ...d, titleField: f.uid }));
                  }
                  const rename = selected.length === 1 && f.uid !== selectedField.uid ? { from: selectedField.uid, to: f.uid } : undefined;
                  const next = updateField(draft.schema, selected, () => f);
                  setSchema(next, rename);
                  if (draft.moves && f.uid !== selectedField.uid) {
                    const [from, to] = [chainAt(draft.schema, selected), chainAt(next, selected)];
                    setDraft(d => ({ ...d, moves: renameInMoves(d.moves ?? [], from, to) }));
                  }
                }}
              />
              {isContentType && selectedField.type === 'blocks' && !selectedField.library && (
                <BlockGroupSettings
                  field={selectedField}
                  groups={blockGroups}
                  projectId={projectId!}
                  contentType={{ uid: saved.uid, title: saved.title }}
                  canEdit={canEdit}
                  canManageGroups={canManageGroups}
                  onChange={f => setSchema(updateField(draft.schema, selected, () => f))}
                  onCreated={() => onGroupsChanged?.()}
                />
              )}
            </Card>
          )}

          {draft.formLayout && (
            <Card title="Form steps">
              <FormStepsEditor
                schema={draft.schema}
                layout={draft.formLayout}
                issues={layoutIssues}
                canEdit={canEdit}
                onChange={formLayout => setDraft(d => ({ ...d, formLayout }))}
              />
            </Card>
          )}

          {isContentType && <VersionHistory projectId={projectId!} uid={saved.uid} />}
        </Stack>

        <TaxonomyContext.Provider value={Object.fromEntries(taxonomies.map(t => [t.uid, { name: t.name, terms: t.terms }]))}>
          <Preview
            schema={draft.schema}
            globalMap={globalMap}
            formLayout={draft.formLayout}
            focus={selected ? draft.schema[selected[0]!]?.uid : undefined}
          />
        </TaxonomyContext.Provider>
      </Box>

      {after}
      </Stack>
      </Box>

      <Dialog
        open={breaking !== null}
        title="Confirm changes"
        onClose={() => setBreaking(null)}
        actions={
          <>
            <Button variant="outlined" onClick={() => setBreaking(null)}>Cancel</Button>
            <Button variant="contained" disabled={saving} onClick={() => save(true)}>Save anyway</Button>
          </>
        }
      >
        <Typography sx={{ mb: 1.5 }}>
          These changes could hide existing data or make existing entries invalid
          {breaking?.entryCount ? ` (this content type has ${breaking.entryCount} entr${breaking.entryCount === 1 ? 'y' : 'ies'})` : ''}:
        </Typography>
        <Box component="ul" sx={{ pl: 2.5, my: 0, '& > li + li': { mt: 0.5 } }}>
          {breaking?.changes.map((c: SchemaChange, i) => <li key={i}><strong>{c.path}</strong>: {c.message}</li>)}
        </Box>
        {breaking?.usedBy && breaking.usedBy.length > 0 && (
          <Typography sx={{ mt: 1.5 }}>Affects: {breaking.usedBy.map(u => u.title).join(', ')}.</Typography>
        )}
        {breaking?.templateFields && (
          <TemplateFieldsOption fields={breaking.templateFields} checked={removeFromTemplates} onChange={setRemoveFromTemplates} />
        )}
      </Dialog>
    </Box>
  );
}

const PREVIEW_NAV_WIDTH = 200;   // the preview's steps list

// Live form for the draft schema, with the same validation entries will get. A form in
// steps is shown a step at a time, as editors get it, with the steps listed on the left
// (over the form on narrow screens); selecting a field in the field list shows its step.
function Preview({ schema, globalMap, formLayout, focus }: {
  schema: FieldDef[];
  globalMap: GlobalFieldMap;
  formLayout?: FormLayout;
  focus?: string;   // the top-level uid of the field selected in the field list
}) {
  const resolved = useMemo(() => resolveSchema(schema, globalMap), [schema, globalMap]);
  const steps = useMemo(() => formSteps(resolved, formLayout), [resolved, formLayout]);
  const [values, setValues] = useState<EntryValues>(() => initialValues(resolved));
  const [check, setCheck] = useState(false);
  const [resets, setResets] = useState(0);   // remounts the form, so rich text editors start empty too
  const [step, setStep] = useState(0);
  const shown = Math.min(step, steps.length - 1);   // steps can be removed while one is shown
  const hasSteps = steps.length > 1;

  // Follows the selection: a newly selected field's step is shown.
  const [followed, setFollowed] = useState(focus);
  if (focus !== followed) {
    setFollowed(focus);
    const i = steps.findIndex(s => s.fields.some(f => f.uid === focus));
    if (i !== -1) setStep(i);
  }

  // Beside the form when there's room, open at first; over it on narrow screens.
  const wide = useMediaQuery((theme: Theme) => theme.breakpoints.up('sm'), { noSsr: true });
  const [navOpenWide, setNavOpenWide] = useState(true);
  const [navOpenNarrow, setNavOpenNarrow] = useState(false);
  const navOpen = wide ? navOpenWide : navOpenNarrow;

  const errors = useMemo(() => {
    if (!check) return {};
    try {
      const r = buildEntryValidator(resolved).safeParse(values);
      return r.success ? {} : entryErrors(r.error);
    } catch {
      return {};   // the draft schema itself is invalid; the field list shows why
    }
  }, [check, resolved, values]);
  const stepHasErrors = (i: number) => {
    const paths = stepPaths(i, steps, undefined);
    return Object.keys(errors).some(k => isUnder(k, paths));
  };
  const anyErrors = Object.keys(errors).length > 0;

  const goTo = (i: number) => {
    setStep(i);
    setNavOpenNarrow(false);
  };

  const stepsNav = (
    <Stack component="nav" id="preview-steps" aria-label="Preview steps" spacing={0.5}>
      {steps.map((s, i) => {
        const invalid = check && stepHasErrors(i);
        return (
          <ListItemButton
            key={i}
            component="button"
            type="button"
            onClick={() => goTo(i)}
            selected={i === shown}
            aria-current={i === shown ? 'step' : undefined}
            title={invalid ? 'Has required fields to fill in or values to fix' : undefined}
            sx={{ width: '100%', justifyContent: 'space-between', gap: 1, borderRadius: 1, py: 1, typography: 'body2', textAlign: 'left' }}
          >
            <Box component="span" sx={{ minWidth: 0, overflowWrap: 'anywhere', flex: 1 }}>{s.title || `Step ${i + 1}`}</Box>
            {check && (
              <Box component="span" aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', flexShrink: 0, bgcolor: invalid ? 'error.main' : 'success.main' }} />
            )}
          </ListItemButton>
        );
      })}
    </Stack>
  );

  return (
    <Card
      title="Preview"
      actions={
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          {hasSteps && (
            <IconButton
              aria-label={navOpen ? 'Hide steps' : 'Show steps'}
              title={navOpen ? 'Hide steps' : 'Show steps'}
              aria-expanded={navOpen}
              aria-controls="preview-steps"
              onClick={() => (wide ? setNavOpenWide(o => !o) : setNavOpenNarrow(o => !o))}
            >
              {navOpen ? <MenuOpenIcon /> : <MenuIcon />}
            </IconButton>
          )}
          <Button variant="outlined" onClick={() => setCheck(c => !c)}>{check ? 'Hide validation' : 'Check validation'}</Button>
          <Button variant="outlined" onClick={() => { setValues(initialValues(resolved)); setCheck(false); setResets(r => r + 1); }}>Reset</Button>
        </Stack>
      }
    >
      <Muted>This is the form editors will fill in. Nothing here is saved.</Muted>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', mt: 2 }}>
        {hasSteps && wide && (
          <Box sx={{
            flexShrink: 0, overflow: 'hidden', width: navOpen ? PREVIEW_NAV_WIDTH + 16 : 0,
            transition: theme => theme.transitions.create('width', { duration: navOpen ? theme.transitions.duration.enteringScreen : theme.transitions.duration.leavingScreen }),
          }}>
            <Drawer variant="persistent" anchor="left" open={navOpen} slotProps={{ paper: { sx: {
              position: 'relative', zIndex: 'auto', width: PREVIEW_NAV_WIDTH, height: 'auto', border: 0, bgcolor: 'transparent',
            } } }}>
              {stepsNav}
            </Drawer>
          </Box>
        )}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {hasSteps && (
            <Typography component="h3" variant="subtitle2" sx={{ mb: 2 }}>
              {steps[shown]!.title || `Step ${shown + 1}`}
              <Typography component="span" variant="body2" color="text.secondary"> · step {shown + 1} of {steps.length}</Typography>
            </Typography>
          )}
          {hasSteps && anyErrors && steps.some((_, i) => i !== shown && stepHasErrors(i)) && (
            <Typography variant="body2" color="error" sx={{ mb: 2 }}>Other steps have values to fix too. They’re marked red.</Typography>
          )}
          {/* The whole value object goes in, so a change keeps the other steps' values. */}
          <FormRenderer key={resets} fields={steps[shown]!.fields} values={values} onChange={setValues} errors={errors} />
          {hasSteps && (
            <Stack direction="row" sx={{ justifyContent: 'space-between', mt: 3, pt: 2, borderTop: 1, borderColor: 'divider' }}>
              <Button variant="outlined" disabled={shown === 0} onClick={() => setStep(shown - 1)}>Previous</Button>
              <Button variant="outlined" disabled={shown === steps.length - 1} onClick={() => setStep(shown + 1)}>Next</Button>
            </Stack>
          )}
        </Box>
      </Box>
      {check && !anyErrors && <Typography variant="body2" color="success.main" sx={{ mt: 2 }}>These values are valid.</Typography>}
      {hasSteps && !wide && (
        <Drawer anchor="left" open={navOpen} onClose={() => setNavOpenNarrow(false)} slotProps={{ paper: { sx: { width: PREVIEW_NAV_WIDTH + 48, maxWidth: '85vw', p: 2 } } }}>
          {stepsNav}
        </Drawer>
      )}
    </Card>
  );
}

function VersionHistory({ projectId, uid }: { projectId: string; uid: string }) {
  const versions = useApi<SchemaVersion[]>(`/projects/${projectId}/content-types/${uid}/versions`);
  const reason = { created: 'Created', updated: 'Edited', global_field_updated: 'Global field changed', sections_updated: 'Team sections changed', reusable_block_updated: 'Reusable block updated', block_group_updated: 'Block group updated' };
  return (
    <Card title="History">
      {versions.loading && <Loading />}
      <List dense disablePadding>
        {versions.data?.map(v => (
          <ListItem key={v.version} divider disableGutters sx={{ justifyContent: 'space-between', gap: 2 }}>
            <Typography variant="body2" component="span"><strong>v{v.version}</strong> {reason[v.reason]}{v.createdBy && ` by ${v.createdBy}`}</Typography>
            <Typography variant="body2" component="time" color="text.secondary" dateTime={v.createdAt}>{new Date(v.createdAt).toLocaleString()}</Typography>
          </ListItem>
        ))}
      </List>
    </Card>
  );
}