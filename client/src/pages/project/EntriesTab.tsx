import { useState, type SubmitEvent } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';
import { BULK_LIMIT, ENTRY_LIST_MAX, ENTRY_PAGE_SIZES, ENTRY_SORTS, ENTRY_SORT_LABELS, PUBLISH_STATUSES, PUBLISH_STATUS_LABELS, flattenTaxonomyTerms, isWorkflowStage, type EntryPageSize, type EntrySort, type Locale, type Permission, type PublishStatus, type WorkflowStage } from '@opencms/shared';
import AddIcon from '@mui/icons-material/Add';
import ArticleOutlinedIcon from '@mui/icons-material/ArticleOutlined';
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import RocketLaunchOutlinedIcon from '@mui/icons-material/RocketLaunchOutlined';
import ScheduleOutlinedIcon from '@mui/icons-material/ScheduleOutlined';
import SearchIcon from '@mui/icons-material/Search';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import Link from '@mui/material/Link';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { Card, CheckboxField, Dialog, EmptyState, ErrorText, Loading } from '../../components/ui';
import { useAuth } from '../../contexts/AuthContext';
import type { DuplicateEntryResponse, Entry, EntryList, ProjectAccess, SchemaSummary, Taxonomy, WorkflowPage } from '../../types/api';
import { api, errorMessage } from '../../utils/api';
import { pageOffset, pageRange } from '../../utils/paging';
import { useApi } from '../../utils/useApi';
import { useDebounced } from '../../utils/useDebounced';
import { AddToReleaseDialog } from '../entries/AddToReleaseDialog';
import { ReleasesView } from '../entries/ReleasesView';
import { stageColor } from '../entries/stages';
import { BulkActionDialog, type BulkChoice } from './BulkActionDialog';
import { ExportEntriesDialog } from './ExportEntriesDialog';
import type { EntryFilters, ExportSelection } from '../../utils/entryExport';
import { ImportEntriesDialog } from './ImportEntriesDialog';
import { ScheduledView } from './ScheduledView';
import { TrashView } from './TrashView';

type Picked = Map<string, { uid: string; title: string }>;   // entry id → its content type

// The selection toolbar's actions, each shown when the role may do it to some entries (the
// server checks every entry).
const BULK_MENU: { choice: BulkChoice; label: string; needs: Permission[] }[] = [
  { choice: 'publish', label: 'Publish…', needs: ['entries.publish.own', 'entries.publish.any'] },
  { choice: 'unpublish', label: 'Unpublish…', needs: ['entries.unpublish.own', 'entries.unpublish.any'] },
  { choice: 'submit', label: 'Submit for review…', needs: ['entries.submit_review'] },
  { choice: 'approve', label: 'Approve…', needs: ['entries.approve'] },
  { choice: 'return_to_draft', label: 'Return to draft…', needs: ['entries.approve', 'entries.update.own', 'entries.update.any'] },
  { choice: 'trash', label: 'Move to the Trash…', needs: ['entries.delete.own', 'entries.delete.any'] },
];

type EntriesTabProps = {
  projectId: string;
  access: ProjectAccess;
  locales: Locale[];
  defaultLocale: string;
};

// The entries list, the Trash (?view=trash), scheduled publishing (?view=scheduled) or
// releases (?view=releases), in the URL so a reload or the back button keeps it. A release
// opened there is `release=<id>` in the URL.
export function EntriesTab(props: EntriesTabProps) {
  const [params, setParams] = useSearchParams();
  const show = (view: 'trash' | 'scheduled' | 'releases' | null, release: string | null = null) => setParams(p => {
    const next = new URLSearchParams(p);
    if (view) next.set('view', view);
    else next.delete('view');
    if (view === 'releases' && release) next.set('release', release);
    else next.delete('release');
    return next;
  });
  const view = params.get('view');
  if (view === 'trash') return <TrashView projectId={props.projectId} onBack={() => show(null)} />;
  if (view === 'scheduled') return <ScheduledView projectId={props.projectId} onBack={() => show(null)} />;
  if (view === 'releases') {
    return (
      <ReleasesView
        projectId={props.projectId}
        access={props.access}
        releaseId={params.get('release')}
        onOpenRelease={id => show('releases', id)}
        onBack={() => show(null)}
      />
    );
  }
  return <EntriesList {...props} onOpen={show} />;
}

function EntriesList({ projectId, access, locales, defaultLocale, onOpen }: EntriesTabProps & { onOpen: (view: 'trash' | 'scheduled' | 'releases') => void }) {
  const navigate = useNavigate();
  const [urlParams] = useSearchParams();
  const initialStage = urlParams.get('stage');
  const initialPublish = urlParams.get('publishStatus');
  const initialSort = urlParams.get('sort');
  const contentTypes = useApi<SchemaSummary[]>(`/projects/${projectId}/content-types`);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [duplicateError, setDuplicateError] = useState('');
  const taxonomies = useApi<Taxonomy[]>(`/projects/${projectId}/taxonomies`);
  const [contentType, setContentType] = useState(urlParams.get('contentType') ?? '');
  const [stage, setStage] = useState<WorkflowStage | ''>(initialStage && isWorkflowStage(initialStage) ? initialStage : '');
  const [taxonomyUid, setTaxonomyUid] = useState('');
  const [termUid, setTermUid] = useState('');
  const [publishStatus, setPublishStatus] = useState<PublishStatus | ''>(
    initialPublish && (PUBLISH_STATUSES as readonly string[]).includes(initialPublish) ? initialPublish as PublishStatus : '',
  );
  const [sort, setSort] = useState<EntrySort>(
    initialSort && (ENTRY_SORTS as readonly string[]).includes(initialSort) ? initialSort as EntrySort : 'updated_desc',
  );
  const [mine, setMine] = useState(false);
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const q = useDebounced(search.trim(), 300);
  const [creating, setCreating] = useState(false);
  const [creatingType, setCreatingType] = useState('');
  const [importing, setImporting] = useState(false);
  // Entries ticked for export: kept across pages and filters until cleared.
  const [picked, setPicked] = useState<Picked>(new Map());
  const [exporting, setExporting] = useState<ExportSelection | null>(null);
  const [bulkMenu, setBulkMenu] = useState<HTMLElement | null>(null);
  const [bulk, setBulk] = useState<BulkChoice | null>(null);
  const [addingToRelease, setAddingToRelease] = useState(false);
  const workflow = useApi<WorkflowPage>(`/projects/${projectId}/workflow`);
  const ownStages = workflow.data?.stages ?? [];
  const canManageReleases = access.permissions.includes('releases.manage');
  // What the selection toolbar's Actions menu offers; the server checks every entry.
  const bulkChoices: { label: string; choose: () => void }[] = [
    ...BULK_MENU
      .filter(m => m.needs.some(p => access.permissions.includes(p)))
      .map(m => ({ label: m.label, choose: () => setBulk(m.choice) })),
    ...(canManageReleases ? [{ label: 'Add to release…', choose: () => setAddingToRelease(true) }] : []),
    // Each stage says who may move entries in and out of it.
    ...(ownStages.length && access.role ? [{ label: 'Move to a stage…', choose: () => setBulk('move' as BulkChoice) }] : []),
  ];
  // Rows per page, kept with the account.
  const { user, savePreferences } = useAuth();
  const [pageSize, setPageSize] = useState<EntryPageSize>(user?.preferences.entryPageSize ?? 25);
  const limit = pageSize === 'all' ? ENTRY_LIST_MAX : pageSize;
  const changePageSize = (size: EntryPageSize) => {
    const next = size === 'all' ? ENTRY_LIST_MAX : size;
    setPageSize(size);
    setOffset(o => Math.floor(o / next) * next);   // the page that holds the first row shown
    savePreferences({ entryPageSize: size }).catch(() => {});   // only a convenience: the list has changed anyway
  };

  const query = new URLSearchParams({
    ...(contentType && { contentType }),
    ...(stage && { stage }),
    ...(taxonomyUid && termUid && { taxonomy: taxonomyUid, term: termUid }),
    ...(publishStatus && { publishStatus }),
    ...(sort !== 'updated_desc' && { sort }),
    ...(mine && { mine: 'true' }),
    ...(q && { q }),
    limit: String(limit),
    offset: String(offset),
  });
  const entries = useApi<EntryList>(`/projects/${projectId}/entries?${query}`);
  // Any filter change starts again from the first page.
  const filter = <T,>(set: (v: T) => void) => (v: T) => { set(v); setOffset(0); };

  // Singletons: content types limited to one entry, opened directly from the quick strip.
  const singletons = (contentTypes.data ?? []).filter(ct => ct.singleton);
  const canCreateType = (uid: string) =>
    access.permissions.includes('entries.create') && (!access.contentTypes || access.contentTypes.includes(uid));
  // A role limited to some content types creates entries of those only; populated singletons can't have a second entry.
  const creatable = access.permissions.includes('entries.create')
    ? (contentTypes.data ?? []).filter(ct => (!access.contentTypes || access.contentTypes.includes(ct.uid)) && !(ct.singleton && ct.singletonEntryId))
    : [];
  const canCreate = creatable.length > 0;
  // Importing makes entries, or updates them: the server checks each row.
  const canImport = (['entries.create', 'entries.update.own', 'entries.update.any'] as Permission[]).some(p => access.permissions.includes(p))
    && (contentTypes.data?.length ?? 0) > 0;
  const total = entries.data?.total ?? 0;
  // Rows deleted from the last page: go back to the last page that has rows.
  if (entries.data && pageOffset(offset, limit, total) !== offset) setOffset(pageOffset(offset, limit, total));

  const items = entries.data?.items ?? [];
  const pickedHere = items.filter(e => picked.has(e.id)).length;
  const pick = (list: typeof items, on: boolean) => setPicked(prev => {
    const next = new Map(prev);
    for (const e of list) {
      if (on) next.set(e.id, e.contentType);
      else next.delete(e.id);
    }
    return next;
  });
  const pickedTypes = [...new Map([...picked.values()].map(ct => [ct.uid, ct])).values()];
  const filters: EntryFilters = { ...(stage && { stage, stageName: workflow.data?.workflow.find(w => w.stage === stage)?.name }), ...(mine && { mine }), ...(q && { q }) };

  return (
    <Card
      title="Entries"
      actions={
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Button variant="outlined" startIcon={<RocketLaunchOutlinedIcon fontSize="small" />} onClick={() => onOpen('releases')}>Releases</Button>
          <Button variant="outlined" startIcon={<ScheduleOutlinedIcon fontSize="small" />} onClick={() => onOpen('scheduled')}>Scheduled</Button>
          <Button variant="outlined" startIcon={<DeleteOutlineIcon fontSize="small" />} onClick={() => onOpen('trash')}>Trash</Button>
          {canImport && <Button variant="outlined" startIcon={<UploadFileOutlinedIcon fontSize="small" />} onClick={() => setImporting(true)}>Import…</Button>}
          {canCreate && <Button variant="contained" startIcon={<AddIcon fontSize="small" />} onClick={() => { setCreatingType(''); setCreating(true); }}>New entry</Button>}
        </Stack>
      }
    >
      {singletons.length > 0 && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center', mb: 2 }}>
          <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 500 }}>Singletons:</Typography>
          {singletons.map(ct => (
            ct.singletonEntryId ? (
              <Button
                key={ct.uid}
                size="small"
                variant="outlined"
                component={RouterLink}
                to={`/projects/${projectId}/entries/${ct.singletonEntryId}`}
              >
                Open {ct.title}
              </Button>
            ) : canCreateType(ct.uid) ? (
              <Button
                key={ct.uid}
                size="small"
                variant="outlined"
                startIcon={<AddIcon fontSize="small" />}
                onClick={() => { setCreatingType(ct.uid); setCreating(true); }}
              >
                Create {ct.title}
              </Button>
            ) : (
              <Chip key={ct.uid} size="small" variant="outlined" label={`${ct.title} (empty)`} />
            )
          ))}
        </Stack>
      )}
      <Box sx={{ p: 1.5, mb: 2.5, borderRadius: 2, bgcolor: 'background.default', border: 1, borderColor: 'divider' }}>
        <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField select label="Content type" value={contentType} onChange={e => filter(setContentType)(e.target.value)} sx={{ minWidth: 180, bgcolor: 'background.paper', borderRadius: 1 }}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">All</MenuItem>
            {contentTypes.data?.map(ct => <MenuItem key={ct.uid} value={ct.uid}>{ct.title}</MenuItem>)}
          </TextField>
          <TextField select label="Stage" value={stage} onChange={e => filter(setStage)(e.target.value as WorkflowStage | '')} sx={{ minWidth: 140, bgcolor: 'background.paper', borderRadius: 1 }}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">All</MenuItem>
            {(workflow.data?.workflow ?? []).map(s => <MenuItem key={s.stage} value={s.stage}>{s.name}</MenuItem>)}
          </TextField>
          {(taxonomies.data?.length ?? 0) > 0 && (
            <>
              <TextField select label="Taxonomy" value={taxonomyUid} onChange={e => { setTaxonomyUid(e.target.value); setTermUid(''); setOffset(0); }} sx={{ minWidth: 150, bgcolor: 'background.paper', borderRadius: 1 }}
                slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
                <MenuItem value="">All</MenuItem>
                {taxonomies.data!.map(t => <MenuItem key={t.uid} value={t.uid}>{t.name}</MenuItem>)}
              </TextField>
              {taxonomyUid && (
                <TextField select label="Term" value={termUid} onChange={e => filter(setTermUid)(e.target.value)} sx={{ minWidth: 160, bgcolor: 'background.paper', borderRadius: 1 }}
                  slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
                  <MenuItem value="">Any</MenuItem>
                  {flattenTaxonomyTerms(taxonomies.data!.find(t => t.uid === taxonomyUid)?.terms ?? []).map(x => (
                    <MenuItem key={x.term.uid} value={x.term.uid} sx={{ pl: 2 + x.depth * 2 }}>{x.term.name}</MenuItem>
                  ))}
                </TextField>
              )}
            </>
          )}
          <TextField select label="Publish status" value={publishStatus} onChange={e => filter(setPublishStatus)(e.target.value as PublishStatus | '')} sx={{ minWidth: 185, bgcolor: 'background.paper', borderRadius: 1 }}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">All</MenuItem>
            {PUBLISH_STATUSES.map(p => <MenuItem key={p} value={p}>{PUBLISH_STATUS_LABELS[p]}</MenuItem>)}
          </TextField>
          <TextField select label="Sort by" value={sort} onChange={e => filter(setSort)(e.target.value as EntrySort)} sx={{ minWidth: 170, bgcolor: 'background.paper', borderRadius: 1 }}>
            {ENTRY_SORTS.map(s => <MenuItem key={s} value={s}>{ENTRY_SORT_LABELS[s]}</MenuItem>)}
          </TextField>
          <TextField
            type="search"
            label="Search"
            placeholder="Titles and text fields"
            value={search}
            onChange={e => filter(setSearch)(e.target.value)}
            sx={{ minWidth: { xs: '100%', sm: 230 }, bgcolor: 'background.paper', borderRadius: 1 }}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon fontSize="small" sx={{ color: 'text.disabled' }} />
                  </InputAdornment>
                ),
              },
            }}
          />
          <CheckboxField label="Only mine" checked={mine} onChange={e => filter(setMine)(e.target.checked)} />
          {total > 0 && (
            <Button
              variant="outlined"
              startIcon={<DownloadOutlinedIcon fontSize="small" />}
              sx={{ ml: 'auto', bgcolor: 'background.paper' }}
              onClick={() => setExporting({ kind: 'all', contentTypes: contentTypes.data ?? [], contentType, filters })}
            >
              Export all…
            </Button>
          )}
        </Stack>
      </Box>

      {entries.loading && !entries.data && <Loading />}
      <ErrorText>{entries.error || duplicateError}</ErrorText>
      {contentTypes.data?.length === 0 && (
        <EmptyState icon={<ArticleOutlinedIcon fontSize="small" />}>
          There are no content types yet. Entries are created from a content type, defined under Content model.
        </EmptyState>
      )}
      {contentTypes.data?.length !== 0 && entries.data?.total === 0 && (
        <EmptyState icon={<SearchIcon fontSize="small" />}>No entries match.</EmptyState>
      )}

      {picked.size > 0 && (
        <Alert
          severity={pickedTypes.length > 1 ? 'warning' : 'info'}
          icon={false}
          sx={{ mb: 2, alignItems: 'center' }}
          action={(
            <Stack direction="row" spacing={1}>
              <Button color="inherit" size="small" onClick={() => setPicked(new Map())}>Clear selection</Button>
              {bulkChoices.length > 0 && (
                <Button variant="outlined" size="small" disabled={picked.size > BULK_LIMIT} aria-haspopup="menu" onClick={e => setBulkMenu(e.currentTarget)}>
                  Actions
                </Button>
              )}
              <Button
                variant="contained"
                size="small"
                disabled={pickedTypes.length > 1}
                onClick={() => setExporting({ kind: 'picked', contentType: pickedTypes[0]!, entryIds: [...picked.keys()] })}
              >
                Export…
              </Button>
            </Stack>
          )}
        >
          {picked.size} selected
          {pickedTypes.length > 1 && ` from ${pickedTypes.length} content types: entries are exported to a spreadsheet one content type at a time.`}
          {picked.size > BULK_LIMIT && ` Actions take at most ${BULK_LIMIT} entries at a time.`}
        </Alert>
      )}
      <Menu anchorEl={bulkMenu} open={!!bulkMenu} onClose={() => setBulkMenu(null)}>
        {bulkChoices.map(m => (
          <MenuItem key={m.label} onClick={() => { setBulkMenu(null); m.choose(); }}>{m.label}</MenuItem>
        ))}
      </Menu>
      {addingToRelease && (
        <AddToReleaseDialog
          open
          projectId={projectId}
          entryIds={[...picked.keys()]}
          onClose={() => setAddingToRelease(false)}
        />
      )}
      {bulk && (
        <BulkActionDialog
          projectId={projectId}
          choice={bulk}
          stages={workflow.data?.workflow ?? []}
          entryIds={[...picked.keys()]}
          onClose={() => setBulk(null)}
          onDone={() => { setPicked(new Map()); entries.reload(); }}
        />
      )}

      {total > 0 && (
        <TableContainer>
          <Table>
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox">
                  <Checkbox
                    size="small"
                    checked={items.length > 0 && pickedHere === items.length}
                    indeterminate={pickedHere > 0 && pickedHere < items.length}
                    onChange={e => pick(items, e.target.checked)}
                    slotProps={{ input: { 'aria-label': 'Select the entries on this page' } }}
                  />
                </TableCell>
                <TableCell>Title</TableCell>
                <TableCell>Content type</TableCell>
                <TableCell>Stage</TableCell>
                {locales.length > 1 && <TableCell>Translations</TableCell>}
                <TableCell>Live in</TableCell>
                <TableCell>Last changed</TableCell>
                {canCreate && <TableCell align="right" sx={{ width: 56 }} />}
              </TableRow>
            </TableHead>
            <TableBody>
              {entries.data!.items.map(e => (
                <TableRow key={e.id} selected={picked.has(e.id)}>
                  <TableCell padding="checkbox">
                    <Checkbox
                      size="small"
                      checked={picked.has(e.id)}
                      onChange={ev => pick([e], ev.target.checked)}
                      slotProps={{ input: { 'aria-label': `Select ${e.title || 'Untitled'}` } }}
                    />
                  </TableCell>
                  <TableCell>
                    <Link component={RouterLink} to={`/projects/${projectId}/entries/${e.id}`} underline="hover" sx={{ fontWeight: 500 }}>{e.title || 'Untitled'}</Link>
                    {e.match && (
                      <Typography variant="body2" sx={{ color: 'text.secondary', maxWidth: 560 }}>
                        <Typography component="span" variant="body2" sx={{ fontWeight: 500 }}>{e.match.field}:</Typography> {e.match.text}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary' }}>{e.contentType.title}</TableCell>
                  <TableCell><Chip size="small" color={stageColor(e.workflowStage)} label={e.stageName} /></TableCell>
                  {locales.length > 1 && (
                    <TableCell>
                      {e.translationStatus && e.translationStatus.length > 0 ? (
                        <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                          {e.translationStatus.map(ts => {
                            const locName = locales.find(l => l.code === ts.locale)?.name ?? ts.locale;
                            const tip = `${locName} (${ts.locale}): ${ts.filled}/${ts.total} translated${ts.publishedIn.length ? ` · Live in ${ts.publishedIn.join(', ')}` : ' · Not published'}`;
                            return (
                              <Tooltip key={ts.locale} title={tip} arrow>
                                <Chip
                                  size="small"
                                  label={ts.locale}
                                  variant={ts.status === 'missing' ? 'outlined' : 'filled'}
                                  color={ts.status === 'complete' ? 'success' : ts.status === 'partial' ? 'warning' : 'default'}
                                />
                              </Tooltip>
                            );
                          })}
                        </Stack>
                      ) : '—'}
                    </TableCell>
                  )}
                  <TableCell sx={{ color: 'text.secondary' }}>
                    {e.publishedIn.length > 0 ? (
                      <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
                        {e.publishedIn.map(env => {
                          const stale = e.staleIn?.includes(env);
                          return (
                            <Chip
                              key={env}
                              size="small"
                              variant="outlined"
                              color={stale ? 'warning' : 'success'}
                              label={env}
                            />
                          );
                        })}
                        {e.hasUnpublishedChanges && (
                          <Chip size="small" color="warning" label="Unpublished changes" />
                        )}
                      </Stack>
                    ) : '—'}
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary' }}>
                    {new Date(e.updatedAt).toLocaleString()}{e.updatedBy.name && ` by ${e.updatedBy.name}`}
                  </TableCell>
                  {canCreate && (
                    <TableCell align="right">
                      {creatable.some(ct => ct.uid === e.contentType.uid) && (
                        <IconButton
                          size="small"
                          aria-label={`Duplicate ${e.title || 'Untitled'}`}
                          title="Duplicate"
                          disabled={duplicatingId !== null}
                          onClick={async () => {
                            setDuplicateError('');
                            setDuplicatingId(e.id);
                            try {
                              const dup = await api<DuplicateEntryResponse>(`/projects/${projectId}/entries/${e.id}/duplicate`, 'POST', {});
                              navigate(`/projects/${projectId}/entries/${dup.id}`, {
                                state: { duplicated: { clearedUniqueFields: dup.clearedUniqueFields, droppedReferences: dup.droppedReferences } },
                              });
                            } catch (err) {
                              setDuplicateError(errorMessage(err));
                              setDuplicatingId(null);
                            }
                          }}
                        >
                          <ContentCopyOutlinedIcon fontSize="small" />
                        </IconButton>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {total > 0 && (
        <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', mt: 2 }}>
          <Typography variant="body2" color="text.secondary">{pageRange(offset, limit, total)}</Typography>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <TextField
              select
              size="small"
              label="Rows per page"
              value={pageSize}
              onChange={e => changePageSize(e.target.value === 'all' ? 'all' : Number(e.target.value) as EntryPageSize)}
              sx={{ minWidth: 130 }}
            >
              {ENTRY_PAGE_SIZES.map(n => <MenuItem key={n} value={n}>{n === 'all' ? 'All' : n}</MenuItem>)}
            </TextField>
            {total > limit && (
              <>
                <Button variant="outlined" disabled={offset === 0} onClick={() => setOffset(o => Math.max(0, o - limit))}>Previous</Button>
                <Button variant="outlined" disabled={offset + limit >= total} onClick={() => setOffset(o => o + limit)}>Next</Button>
              </>
            )}
          </Stack>
        </Stack>
      )}

      {exporting && (
        <ExportEntriesDialog
          projectId={projectId}
          selection={exporting}
          locales={locales}
          defaultLocale={defaultLocale}
          onClose={() => setExporting(null)}
        />
      )}

      {importing && (
        <ImportEntriesDialog
          projectId={projectId}
          contentTypes={contentTypes.data ?? []}
          initialType={contentType}
          onClose={() => setImporting(false)}
          onDone={() => entries.reload()}
        />
      )}

      {canCreate && (
        <NewEntryDialog
          key={`${creating}:${creatingType || contentType}`}
          open={creating}
          projectId={projectId}
          contentTypes={creatable}
          initialType={creatable.some(ct => ct.uid === (creatingType || contentType)) ? (creatingType || contentType) : ''}
          onClose={() => { setCreating(false); setCreatingType(''); }}
        />
      )}
    </Card>
  );
}

// Asks for the title up front, so no nameless drafts are left behind.
function NewEntryDialog({ open, projectId, contentTypes, initialType, onClose }: {
  open: boolean;
  projectId: string;
  contentTypes: SchemaSummary[];
  initialType: string;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [type, setType] = useState(initialType || contentTypes[0]!.uid);
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const selected = contentTypes.find(ct => ct.uid === type) ?? contentTypes[0]!;

  async function handleCreate(e: SubmitEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const created = await api<Entry>(`/projects/${projectId}/entries`, 'POST', {
        contentType: selected.uid,
        fields: { [selected.titleField ?? 'title']: title },
      });
      navigate(`/projects/${projectId}/entries/${created.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      title="New entry"
      onClose={onClose}
      actions={
        <>
          <Button variant="outlined" onClick={onClose}>Cancel</Button>
          <Button variant="contained" type="submit" form="new-entry" disabled={busy || !title.trim()}>Create</Button>
        </>
      }
    >
      <Stack component="form" id="new-entry" onSubmit={handleCreate} spacing={2} sx={{ pt: 1 }}>
        <TextField select label="Content type" value={selected.uid} onChange={e => setType(e.target.value)} fullWidth>
          {contentTypes.map(ct => <MenuItem key={ct.uid} value={ct.uid}>{ct.title}</MenuItem>)}
        </TextField>
        <TextField label="Title" value={title} onChange={e => setTitle(e.target.value)} required autoFocus fullWidth />
        <ErrorText>{error}</ErrorText>
      </Stack>
    </Dialog>
  );
}