import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  BLOCK_KEY,
  TRASH_RETENTION_DAYS,
  buildEntryValidator,
  entryErrors,
  formSteps,
  initialBlock,
  initialValues,
  libraryField,
  pageTitle,
  resolveEntryUrl,
  sectionBlock,
  stageLabel,
  type BlocksField,
  type EntryValues,
  type EntryView,
  type FieldDef,
  type IdCounters,
  type OutputFormat,
  type RecountOrder,
  type ScheduleAction,
  type CustomStage,
  type WorkflowStage,
} from '@opencms/shared';
import { AppShell } from '../../components/AppShell';
import { ResizableSplit } from '../../components/ResizableSplit';
import { FormRenderer } from '../../components/form/FormRenderer';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Drawer from '@mui/material/Drawer';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import IconButton from '@mui/material/IconButton';
import ListItemButton from '@mui/material/ListItemButton';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutlined';
import CloseIcon from '@mui/icons-material/Close';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutlineOutlined';
import CircularProgress from '@mui/material/CircularProgress';
import MenuIcon from '@mui/icons-material/Menu';
import MenuOpenIcon from '@mui/icons-material/MenuOpen';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import type { Theme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import { Card, Dialog, ErrorText, Loading, Muted, Tabs } from '../../components/ui';
import { useAuth } from '../../contexts/AuthContext';
import type { DocumentExport, DuplicateEntryResponse, Entry, EntryActions, EntryVersion, EntryVersionDetail, Environment, IncomingReferencesResponse, InvalidEntryDetails, Project, ProjectAccess, PublishEntryResponse, ScheduledAction, ScheduledList, TeamSection, WorkflowPage } from '../../types/api';
import { ApiError, api, errorCode, errorMessage } from '../../utils/api';
import { Autosaver, type SaveStatus } from '../../utils/autosaver';
import { EntrySavers, hasConflict, hasUnsavedChanges, shownStatus } from '../../utils/entrySavers';
import { useApi } from '../../utils/useApi';
import { useDebounced } from '../../utils/useDebounced';
import { stepOfPath, stepPaths } from '../../utils/entrySteps';
import { placeAfter } from '../../utils/reorder';
import { dragRowSx, useDragReorder } from '../../utils/useDragReorder';
import { AssetContext, useAssetSource } from '../../components/form/assetContext';
import { DiagramContext, useDiagramSource } from '../../components/form/diagramContext';
import { IdContext, type IdSource } from '../../components/form/idContext';
import { ReferenceContext, useReferenceSource } from '../../components/form/referenceContext';
import { TaxonomyContext } from '../../components/form/taxonomyContext';
import { RecountIdsDialog } from './RecountIdsDialog';
import { DocumentEditor } from './DocumentEditor';
import { DocumentPanel } from './DocumentPanel';
import { FrontendEditor } from './FrontendEditor';
import { pickTemplate, useTemplateChoice } from './documentPreview';
import { ExportList, ExportMenu, ExportNotice } from './EntryExports';
import { useEntryExports } from './useEntryExports';
import { NewSectionDialog, type NewSection } from './NewSectionDialog';
import { FixedContentTypeDialog, type FixedContentTypeRequest } from './FixedContentTypeDialog';
import { AddToReleaseDialog } from './AddToReleaseDialog';
import { PublishDialog } from './PublishDialog';
import { EntryComments } from './EntryComments';
import { EntryReferencesDrawer, TrashReferenceWarningDialog } from './EntryReferencesDrawer';
import { EditWarning, PresenceList } from './EntryPresence';
import { usePresence } from './usePresence';
import { formatWhen, scheduledActionLabel } from '../../utils/scheduleTime';
import { TranslationEditor } from './TranslationEditor';
import { VersionChanges } from './VersionChanges';
import { stickyEditorBarSx, stickyEditorBodySx, stickyEditorShellSx, stickyMaxHeight } from '../../utils/stickyLayout';
import { saveStatusPresentation } from '../../utils/uxFeedback';
import { stageColor } from './stages';

const AUTOSAVE_DELAY_MS = 1200;
const NAV_WIDTH = 240;   // the steps drawer's

export function EntryEditorPage() {
  const { projectId, entryId } = useParams<{ projectId: string; entryId: string }>();
  // Never the previous entry's form under this entry's address (Back/Forward, notification links).
  const entry = useApi<Entry>(`/projects/${projectId}/entries/${entryId}`, { onlyThisPath: true });
  // Whether "Add to release…" shows: the caller's project permissions. Loaded before the editor
  // shows, so the button doesn't come in late and push the others along under the pointer.
  const access = useApi<ProjectAccess>(`/projects/${projectId}/me`);
  const back = { label: 'Entries', to: `/projects/${projectId}?tab=entries` };
  // Set by a reload that should show the last page (one just added with a new section), or
  // stay in a language (Load their version while translating).
  const [openLastPage, setOpenLastPage] = useState(false);
  const [openLocale, setOpenLocale] = useState<string | undefined>(undefined);
  const reload = ({ lastPage = false, locale }: ReloadOptions = {}) => { setOpenLastPage(lastPage); setOpenLocale(locale); entry.reload(); };

  // Full width: the steps stay on the left beside the form or the document (and its panel).
  if ((entry.loading && !entry.data) || (access.loading && !access.data)) return <AppShell breadcrumbs={[back]} fullWidth><Loading /></AppShell>;
  if (!entry.data) return <AppShell breadcrumbs={[back]} fullWidth><ErrorText>{entry.error || 'Entry not found'}</ErrorText></AppShell>;

  return (
    <AppShell breadcrumbs={[back]} fullWidth lockedViewport>
      {/* Re-mounted after a reload, so the form starts from the server's version. */}
      <Editor
        key={`${entry.data.id}:${entry.data.version}`} projectId={projectId!} saved={entry.data} onReload={reload} openLastPage={openLastPage} openLocale={openLocale}
        canManageReleases={!!access.data?.permissions.includes('releases.manage')}
      />
    </AppShell>
  );
}

const errorsOf = (validator: ReturnType<typeof buildEntryValidator>, values: EntryValues) => {
  const r = validator.safeParse(values);
  return r.success ? {} : entryErrors(r.error);
};

interface ReloadOptions { lastPage?: boolean; locale?: string }

function Editor({ projectId, saved, onReload, openLastPage, openLocale, canManageReleases }: {
  projectId: string;
  saved: Entry;
  onReload: (options?: ReloadOptions) => void;
  openLastPage: boolean;
  openLocale: string | undefined;
  canManageReleases: boolean;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, savePreferences } = useAuth();
  const base = `/projects/${projectId}/entries/${saved.id}`;
  const schema = saved.contentType.schema;
  const environments = useApi<Environment[]>(`/projects/${projectId}/environments`);
  const previewEnvs = useMemo(() => (environments.data ?? []).filter(e => !!e.baseUrl), [environments.data]);
  const scheduled = useApi<ScheduledList>(`/projects/${projectId}/scheduled?entry=${saved.id}`);
  const incomingRefs = useApi<IncomingReferencesResponse>(`${base}/references`);
  const dupNoticeState = (location.state as { duplicated?: { clearedUniqueFields?: string[]; droppedReferences?: number } } | null)?.duplicated;
  const [dupNotice, setDupNotice] = useState(dupNoticeState ?? null);
  const [showReferences, setShowReferences] = useState(false);
  const [confirmTrashRefs, setConfirmTrashRefs] = useState(false);
  const [trashing, setTrashing] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const upcoming = scheduled.data?.upcoming ?? [];
  // A flexible document's pages (a blocks field using the team's sections) are navigated
  // one by one after the steps, so that field leaves its step (and a step it empties).
  const library = useMemo(() => libraryField(schema), [schema]);
  const steps = useMemo(() => {
    const all = formSteps(schema, saved.contentType.formLayout);
    if (!library) return all;
    const kept = all.map(s => ({ ...s, fields: s.fields.filter(f => f.uid !== library.uid) })).filter(s => s.fields.length > 0);
    return kept.length === 1 && kept[0]!.title === 'Fields' ? [{ ...kept[0]!, title: 'Details' }] : kept;
  }, [schema, saved.contentType.formLayout, library]);
  const fullValidator = useMemo(() => buildEntryValidator(schema), [schema]);
  const draftValidator = useMemo(() => buildEntryValidator(schema, {}, { partial: true }), [schema]);

  const [values, setValues] = useState<EntryValues>(() => ({ ...initialValues(schema), ...saved.fields }));
  const [meta, setMeta] = useState<Entry>(saved);   // stage, version, actions: updated by every save
  const [step, setStep] = useState(() => {
    const savedPages = library && Array.isArray(saved.fields[library.uid]) ? (saved.fields[library.uid] as unknown[]).length : 0;
    return openLastPage && savedPages ? steps.length + savedPages - 1 : 0;
  });
  // The step list follows a click at once; the form renders the new step in the
  // background (a newer click interrupts it), since a long step takes a while to build.
  const shownStep = useDeferredValue(step);
  const switching = shownStep !== step;
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [showRequired, setShowRequired] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState('');
  const [pendingTransition, setPendingTransition] = useState<EntryActions['transitions'][number] | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [searchParams] = useSearchParams();
  // The steps drawer: beside the content on wide screens, open at first; over it on narrow
  // ones (no room beside), closed at first and closed again once a step is picked.
  const wide = useMediaQuery((theme: Theme) => theme.breakpoints.up('lg'), { noSsr: true });
  const [navOpenWide, setNavOpenWide] = useState(true);
  const [navOpenNarrow, setNavOpenNarrow] = useState(false);
  const navOpen = wide ? navOpenWide : navOpenNarrow;
  const closeNarrowNav = () => setNavOpenNarrow(false);
  const [showDocument, setShowDocument] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [addingToRelease, setAddingToRelease] = useState(false);
  // Documents: the template shown (document view, Preview) and the Preview's language,
  // which the Export menu makes its files from; the export just made, followed until it's
  // ready; and the latest exports, for the history.
  const templateChoice = useTemplateChoice(projectId, saved.contentType.uid);
  const [previewLocale, setPreviewLocale] = useState(saved.defaultLocale);
  const [madeExport, setMadeExport] = useState<DocumentExport | null>(null);
  const exports = useEntryExports(projectId, saved.id, showHistory || madeExport !== null);
  // Bumped when values are replaced from outside (a restore), or pages are added, moved or
  // removed, to remount the form's editors (a rich text editor reads its value when it mounts).
  const [formKey, setFormKey] = useState(0);
  // The Add page dialog: picking a section, or (team admins) making a new one.
  const [addingPage, setAddingPage] = useState<false | 'pick' | 'new'>(false);
  const [makingType, setMakingType] = useState(false);
  // The language being edited; another than the default shows the TranslationEditor.
  const [locale, setLocale] = useState(() => (openLocale && saved.locales.some(l => l.code === openLocale) ? openLocale : saved.defaultLocale));
  const [translationStatus, setTranslationStatus] = useState<SaveStatus>('saved');
  const translating = locale !== saved.defaultLocale;
  // The entry's saving and the open translation's: the one shown, and both for the rest.
  const saveStatuses = { main: status, translation: translating ? translationStatus : null };
  const shownSaveStatus = shownStatus(saveStatuses);
  const conflict = hasConflict(saveStatuses);
  const unsaved = hasUnsavedChanges(saveStatuses);
  // The form, or the document to click on (each person's last choice, kept in their
  // settings). Translations are edited in the form.
  const canUseFrontend = !!saved.contentType.urlPattern && previewEnvs.length > 0;
  const [preferredView, setPreferredView] = useState<EntryView>(user?.preferences.entryView ?? 'form');
  const view: EntryView = translating ? 'form' : preferredView === 'frontend' && !canUseFrontend ? 'form' : preferredView;
  // A step to scroll the document view to (a new `seq` for each request): the paths it covers.
  // Cleared on leaving the view, so it isn't made again when the view comes back.
  const [jump, setJump] = useState<{ paths: string[]; seq: number } | null>(null);
  const jumpTo = (i: number) => setJump(j => ({ paths: stepPaths(i, steps, library?.uid), seq: (j?.seq ?? 0) + 1 }));
  function chooseView(next: EntryView) {
    setPreferredView(next);
    if (next === 'document' && step > 0) jumpTo(step);   // the document opens where the form was
    else setJump(null);
    savePreferences({ entryView: next }).catch(() => {});   // only a convenience: this page has switched anyway
  }
  const localeName = (code: string) => saved.locales.find(l => l.code === code)?.name ?? code;
  // What Export makes the file from: the template shown (the document view has no Word
  // templates), in the Preview's language; the document view shows the default language.
  const exportTemplateId = pickTemplate(templateChoice.templates.data, templateChoice.chosen, view === 'document');
  const exportTemplate = templateChoice.templates.data?.find(t => t.id === exportTemplateId);
  const exportLocale = view === 'document' ? saved.defaultLocale : previewLocale;
  const madeLatest = (madeExport && exports.data?.find(e => e.id === madeExport.id)) || madeExport;
  // Titles of linked entries, for the reference pickers and the document preview.
  const references = useReferenceSource(projectId, saved.referenced);
  const assets = useAssetSource(projectId, saved.actions.canUploadAssets, saved.assets);
  const diagrams = useDiagramSource(projectId, saved.diagrams);

  // Read by the save callback, which outlives renders.
  const versionRef = useRef(saved.version);
  const restoredFromRef = useRef<number | undefined>(undefined);
  // The highest number each list with Auto IDs has given out, per the saved entry and
  // this form session (a removed unsaved item doesn't free its number again).
  const idMarks = useRef<IdCounters>({ ...saved.idCounters });

  const saverRef = useRef<Autosaver<EntryValues> | null>(null);
  // Both savers (the TranslationEditor adds its own), for what has to wait for every change.
  const saversRef = useRef(new EntrySavers());
  useEffect(() => {
    const saver = new Autosaver<EntryValues>({ ...initialValues(schema), ...saved.fields }, {
      delayMs: AUTOSAVE_DELAY_MS,
      canSave: v => draftValidator.safeParse(v).success,
      isConflict: err => errorCode(err) === 'stale_version',
      onStatus: (s, err) => {
        setStatus(s);
        if (s === 'error' && errorCode(err) === 'invalid_entry') setServerErrors(((err as ApiError).details as InvalidEntryDetails).errors);
      },
      save: async v => {
        const restoredFrom = restoredFromRef.current;
        const res = await api<Entry>(base, 'PUT', { fields: v, version: versionRef.current, ...(restoredFrom && { restoredFrom }) });
        versionRef.current = res.version;
        restoredFromRef.current = undefined;
        // The server may have numbered items the form hasn't (the document view): never
        // fall behind the numbers it has given out.
        for (const [key, n] of Object.entries(res.idCounters)) idMarks.current[key] = Math.max(idMarks.current[key] ?? -Infinity, n);
        setMeta(res);
      },
    });
    saverRef.current = saver;
    saversRef.current.main = saver;
    return () => saver.dispose();   // saves a pending change when leaving the page
  }, [base, schema, saved.fields, draftValidator]);
  // Saves the entry's changes and the open translation's; false if one couldn't be.
  const saveAll = () => saversRef.current.saveAll();
  // Created by the effect above, before any user input can arrive. Child effects run first,
  // though, so `change` doesn't count on it: a field reporting a change as it mounts
  // mustn't take the page down.
  const saver = () => saverRef.current!;

  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  // Who else has the entry open; the form waits while someone else is editing, until you
  // choose to edit anyway (never in the middle of your own edits).
  const presence = usePresence(projectId, saved.id);
  const canEdit = meta.actions.canEdit && !conflict && !presence.warning?.blocking;
  // A list with Auto IDs asks for its counter (the form numbers new items itself) and, when
  // the entry can be edited, offers its Recount IDs button.
  const [recounting, setRecounting] = useState<{ key: string; name: string } | null>(null);
  const idSource: IdSource = {
    counterFor: key => idMarks.current[key],
    noteCounter: (key, counter) => { idMarks.current[key] = Math.max(idMarks.current[key] ?? -Infinity, counter); },
    // Read by the form's ID lists; absent when the entry can't be edited.
    onRecount: canEdit ? (key: string, name: string) => setRecounting({ key, name }) : undefined,
  };
  const fullErrors = useMemo(() => errorsOf(fullValidator, values), [fullValidator, values]);
  // Shown once typing pauses, so a half-typed email isn't flagged mid-word.
  const debouncedValues = useDebounced(values, 600);
  const draftErrors = useMemo(() => errorsOf(draftValidator, debouncedValues), [draftValidator, debouncedValues]);
  const errors = { ...(showRequired ? fullErrors : draftErrors), ...serverErrors };

  // Views: the steps, then one per page. `step` is an index into them.
  const pages = library && Array.isArray(values[library.uid]) ? (values[library.uid] as EntryValues[]) : [];
  const viewCount = steps.length + pages.length;
  const shown = Math.min(shownStep, viewCount - 1);
  const pageIndex = shown >= steps.length ? shown - steps.length : null;   // the page open, if any
  const hasErrorsUnder = (path: string) => Object.keys(fullErrors).some(k => k === path || k.startsWith(`${path}.`));
  const stepHasErrors = (i: number) => (i < steps.length
    ? steps[i]!.fields.some(f => hasErrorsUnder(f.uid))
    : hasErrorsUnder(`${library!.uid}.${i - steps.length}`));
  // The pages as a whole (e.g. a required field with none yet): shown under the page list.
  const pagesError = library ? fullErrors[library.uid] : undefined;
  const firstWithErrors = Array.from({ length: viewCount }, (_, i) => i).findIndex(stepHasErrors);
  const firstStepWithErrors = firstWithErrors === -1 && pagesError ? steps.length - 1 : firstWithErrors;

  // Shows step (or page) i: the form switches to it, the document scrolls to it.
  function goTo(i: number) {
    setStep(i);
    closeNarrowNav();
    if (view === 'document') jumpTo(i);
  }
  // The document view reports the part being read as it scrolls: its step is the one marked.
  function scrolledTo(path: string) {
    const i = stepOfPath(path, steps, library?.uid, pages.length);
    if (i !== -1) setStep(i);
  }

  function change(next: EntryValues) {
    presence.edited();
    setValues(next);
    setServerErrors({});
    saverRef.current?.update(next);
  }

  function applyEntry(res: Entry) {
    versionRef.current = res.version;
    setMeta(res);
  }

  // Asks for a comment, unless the entry can't move yet because fields are missing.
  function startTransition(t: EntryActions['transitions'][number]) {
    setActionError('');
    if (t.requiresValid && firstStepWithErrors !== -1) {
      // The form says what's missing, and stops saying it once it's fixed.
      setShowRequired(true);
      goTo(firstStepWithErrors);
      return;
    }
    setPendingTransition(t);
  }

  async function runTransition(to: WorkflowStage, comment: string) {
    setActionError('');
    if (!(await saveAll())) {
      setActionError('Your latest changes couldn’t be saved, so the entry wasn’t moved.');
      return;
    }
    try {
      applyEntry(await api<Entry>(`${base}/workflow`, 'POST', { to, version: versionRef.current, ...(comment.trim() && { comment }) }));
    } catch (err) {
      if (errorCode(err) === 'invalid_entry') {
        setShowRequired(true);
        setServerErrors(((err as ApiError).details as InvalidEntryDetails).errors);
      }
      setActionError(errorMessage(err));
    }
  }

  // Publishes what's saved, so pending changes are saved first.
  async function publish(environments: string[], referenceIds?: string[], locales?: string[]) {
    if (firstStepWithErrors !== -1) {
      setShowRequired(true);
      goTo(firstStepWithErrors);
      throw new Error('Fill in the required fields before publishing.');
    }
    if (!(await saveAll())) throw new Error('Your latest changes couldn’t be saved, so nothing was published.');
    const res = await api<PublishEntryResponse>(`${base}/publish`, 'POST', {
      environments,
      version: versionRef.current,
      ...(referenceIds?.length ? { referenceIds } : {}),
      ...(locales?.length ? { locales } : {}),
    });
    applyEntry(res);
  }

  async function duplicate() {
    setActionError('');
    if (!(await saveAll())) {
      setActionError('Your latest changes couldn’t be saved, so the entry wasn’t duplicated.');
      return;
    }
    setDuplicating(true);
    try {
      const dup = await api<DuplicateEntryResponse>(`${base}/duplicate`, 'POST', {});
      navigate(`/projects/${projectId}/entries/${dup.id}`, {
        state: { duplicated: { clearedUniqueFields: dup.clearedUniqueFields, droppedReferences: dup.droppedReferences } },
      });
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setDuplicating(false);
    }
  }

  // Exports the saved entry, so pending changes are saved first. The notice follows it.
  async function exportAs(format: OutputFormat) {
    setActionError('');
    if (!(await saveAll())) {
      setActionError('Your latest changes couldn’t be saved, so nothing was exported: the export uses the saved entry.');
      return;
    }
    try {
      const made = await api<DocumentExport>(`${base}/exports`, 'POST', {
        format, templateId: exportTemplateId || null, ...(exportLocale !== saved.defaultLocale && { locale: exportLocale }),
      });
      setMadeExport(made);
      exports.reload();
    } catch (err) {
      setActionError(errorMessage(err));
    }
  }

  async function unpublish(environments: string[], locales?: string[]) {
    applyEntry(await api<Entry>(`${base}/unpublish`, 'POST', { environments, ...(locales?.length ? { locales } : {}) }));
  }

  // Scheduled publishing goes out as the entry is saved then; pending changes are saved now.
  async function schedulePublishing(action: ScheduleAction, environments: string[], at: Date) {
    if (!(await saveAll())) throw new Error('Your latest changes couldn’t be saved, so nothing was scheduled.');
    try {
      for (const environment of environments) await api(`${base}/schedule`, 'POST', { action, environment, at: at.toISOString() });
    } finally {
      scheduled.reload();
    }
  }

  async function cancelScheduled(s: ScheduledAction) {
    try {
      await api(`/projects/${projectId}/scheduled/${s.id}`, 'DELETE');
    } finally {
      scheduled.reload();
    }
  }

  function restore(version: EntryVersionDetail) {
    const next = { ...initialValues(schema), ...version.fields };
    restoredFromRef.current = version.version;
    change(next);
    setFormKey(k => k + 1);
    if (saver().isSaved) restoredFromRef.current = undefined;   // nothing to restore
    else void saver().flush();
  }

  // Numbers a list's items again on request (POST /recount-ids): the entry is saved
  // first, and the recounted one is loaded back the way a restored version is — the form
  // remounts, the autosaver takes the values as saved, the counters start over.
  async function recountIds(mode: RecountOrder) {
    const key = recounting?.key;
    setRecounting(null);
    setActionError('');
    if (!key) return;
    if (!(await saveAll())) {
      setActionError('Your latest changes couldn’t be saved, so the IDs weren’t recounted.');
      return;
    }
    try {
      const res = await api<Entry>(`${base}/recount-ids`, 'POST', { field: key, mode, version: versionRef.current });
      applyEntry(res);
      idMarks.current = { ...res.idCounters };
      const next = { ...initialValues(schema), ...res.fields };
      setValues(next);
      setServerErrors({});
      saver().reset(next);
      setFormKey(k => k + 1);
    } catch (err) {
      setActionError(errorMessage(err));
    }
  }

  async function doTrash() {
    setTrashing(true);
    try {
      await api(base, 'DELETE');
      navigate(`/projects/${projectId}?tab=entries`);
    } catch (err) {
      setActionError(errorMessage(err));
      setTrashing(false);
      setConfirmTrashRefs(false);
    }
  }

  async function remove() {
    if ((incomingRefs.data?.total ?? 0) > 0) {
      setConfirmTrashRefs(true);
      return;
    }
    if (!confirm(`Move "${meta.title || 'Untitled'}" to the Trash? It leaves every environment now, and can be restored from the Trash for ${TRASH_RETENTION_DAYS} days before it's deleted for good.`)) return;
    await doTrash();
  }

  function setPages(next: EntryValues[], show?: number) {
    change({ ...values, [library!.uid]: next });
    setFormKey(k => k + 1);
    if (show !== undefined) setStep(steps.length + show);
  }
  // A new section of the team's, then a page of it at the end. The content type changes
  // (it gets the section), so the entry is saved with the page and loaded again.
  async function createSection(section: NewSection) {
    if (!(await saveAll())) throw new Error('Your latest changes couldn’t be saved, so the section wasn’t created.');
    const { teamId } = await api<Project>(`/projects/${projectId}`);
    const created = await api<TeamSection>(`/teams/${teamId}/sections`, 'POST', { ...section, titleField: 'title' });
    const field = { ...library!, blocks: [...library!.blocks, sectionBlock({ ...created, titleField: created.titleField ?? undefined })] };
    await api<Entry>(base, 'PUT', { fields: { ...values, [library!.uid]: [...pages, initialBlock(field, created.uid)] }, version: versionRef.current });
    onReload({ lastPage: true });
  }

  // A fixed content type shaped like this document; then its copy of the entry, or the
  // content type itself.
  async function makeContentType(request: FixedContentTypeRequest) {
    if (!(await saveAll())) throw new Error('Your latest changes couldn’t be saved, so nothing was made.');
    const made = await api<{ contentType: { uid: string }; entry: { id: string } | null }>(`${base}/content-type`, 'POST', request);
    navigate(made.entry ? `/projects/${projectId}/entries/${made.entry.id}` : `/projects/${projectId}/content-types/${made.contentType.uid}`);
  }

  function addPage(sectionUid: string) {
    setAddingPage(false);
    setPages([...pages, initialBlock(library!, sectionUid)]);
    goTo(steps.length + pages.length);
  }
  // Moves page i after page `after` (-1: first), as the arrows and dragging in the list
  // do. The page that's open stays open, wherever it ends up.
  function placePage(i: number, after: number) {
    const placed = placeAfter(pages.map((_, j) => j), i, after);
    if (placed.index === i) return;
    setPages(placed.list.map(j => pages[j]!), pageIndex === null ? undefined : placed.list.indexOf(pageIndex));
  }
  const movePage = (i: number, to: number) => placePage(i, to < i ? to - 1 : to);
  const pageDrag = useDragReorder(([i], after) => placePage(i!, after), canEdit);
  function removePage(i: number) {
    if (!confirm(`Remove the page "${pageTitle(library!, pages[i])}" and what's on it?`)) return;
    setPages(pages.filter((_, j) => j !== i), pages.length > 1 ? Math.max(0, i - 1) : undefined);
    if (pages.length === 1) setStep(steps.length - 1);
  }

  const title = (values[saved.contentType.titleField] as string | undefined)?.trim() || 'Untitled';
  const siteUrl = useMemo(
    () => (canUseFrontend ? resolveEntryUrl(previewEnvs[0]?.baseUrl, saved.contentType.urlPattern, { id: saved.id, uid: saved.contentType.uid, locale, fields: values }) : null),
    [canUseFrontend, previewEnvs, saved.contentType.urlPattern, saved.id, saved.contentType.uid, locale, values],
  );
  const current = steps[Math.min(shown, steps.length - 1)]!;
  const showNav = (steps.length > 1 || !!library) && !translating;
  const viewTitle = (i: number) => (i < steps.length ? steps[i]!.title : pageTitle(library!, pages[i - steps.length]));

  // The active form or translation card, reused both standalone and beside the resizable preview.
  const formPane = translating ? (
    <TranslationEditor
      key={locale}
      base={base}
      locale={locale}
      localeName={localeName(locale)}
      defaultName={localeName(saved.defaultLocale)}
      schema={schema}
      entry={meta}
      canEdit={canEdit}
      versionRef={versionRef}
      saversRef={saversRef}
      onSaved={applyEntry}
      onStatus={s => { if (s === 'pending') presence.edited(); setTranslationStatus(s); }}
    />
  ) : (
    <Box aria-busy={switching || undefined} sx={{ opacity: switching ? 0.6 : 1, transition: 'opacity 150ms' }}>
      <Card
        title={showNav ? viewTitle(shown) : 'Fields'}
        // Off while another step is being shown, so they never act on the page that's going.
        actions={pageIndex !== null && canEdit ? (
          <Stack direction="row">
            <IconButton size="small" aria-label="Move page up" title="Move up" disabled={switching || pageIndex === 0} onClick={() => movePage(pageIndex, pageIndex - 1)}><ArrowUpwardIcon fontSize="small" /></IconButton>
            <IconButton size="small" aria-label="Move page down" title="Move down" disabled={switching || pageIndex === pages.length - 1} onClick={() => movePage(pageIndex, pageIndex + 1)}><ArrowDownwardIcon fontSize="small" /></IconButton>
            <Button variant="outlined" color="error" size="small" disabled={switching} onClick={() => removePage(pageIndex)} sx={{ ml: 1 }}>Remove page</Button>
          </Stack>
        ) : undefined}
      >
        {showRequired && firstStepWithErrors !== -1 && (
          <Typography variant="body2" color="error" sx={{ mb: 2 }}>Some required fields are empty or invalid. Steps that need attention are marked red.</Typography>
        )}
        {pageIndex === null ? (
          // The whole value object goes in, so a change keeps the other steps' values.
          <FormRenderer key={formKey} fields={current.fields} values={values} onChange={change} errors={errors} disabled={!canEdit} />
        ) : (
          <PageForm
            key={`${formKey}:${pageIndex}`}
            field={library!}
            index={pageIndex}
            value={pages[pageIndex]!}
            onChange={v => change({ ...values, [library!.uid]: pages.map((p, j) => (j === pageIndex ? { ...v, [BLOCK_KEY]: p[BLOCK_KEY] } : p)) })}
            errors={errors}
            disabled={!canEdit}
          />
        )}
        {viewCount > 1 && (
          <Stack direction="row" sx={{ justifyContent: 'space-between', mt: 3, pt: 2, borderTop: 1, borderColor: 'divider' }}>
            <Button variant="outlined" disabled={shown === 0} onClick={() => setStep(shown - 1)}>Previous</Button>
            <Button variant="outlined" disabled={shown === viewCount - 1} onClick={() => setStep(shown + 1)}>Next</Button>
          </Stack>
        )}
      </Card>
    </Box>
  );

  // The steps (then a flexible document's pages), in the drawer beside the content on wide
  // screens, or over it on narrow ones.
  const stepsNav = (
    <Stack component="nav" id="entry-steps" aria-label="Form steps" spacing={0.5}>
      {Array.from({ length: viewCount }, (_, i) => {
        const incomplete = stepHasErrors(i);
        // Pages can be dragged to another place among the pages.
        const pagePath = i >= steps.length ? [i - steps.length] : null;
        return (
          <Box key={i}>
            {i === steps.length && <PagesHeading field={library!} />}
            <ListItemButton
              component="button"
              type="button"
              onClick={() => goTo(i)}
              selected={i === step}
              aria-current={i === step ? 'step' : undefined}
              title={incomplete ? 'Has required fields to fill in or values to fix' : 'Complete'}
              {...(pagePath && pageDrag.rowProps(pagePath))}
              sx={{
                width: '100%', justifyContent: 'space-between', gap: 1, borderRadius: 1, py: 1, typography: 'body2', textAlign: 'left',
                ...(pagePath && dragRowSx(pageDrag.dropSide(pagePath), pageDrag.isDragged(pagePath))),
              }}
            >
              {pagePath && canEdit && <DragIndicatorIcon fontSize="small" aria-hidden sx={{ color: 'text.disabled', cursor: 'grab', ml: -1 }} />}
              <Box component="span" sx={{ minWidth: 0, overflowWrap: 'anywhere', flex: 1 }}>{viewTitle(i)}</Box>
              <Box
                component="span"
                aria-hidden
                sx={{ width: 8, height: 8, borderRadius: '50%', flexShrink: 0, bgcolor: incomplete ? (showRequired ? 'error.main' : 'action.disabled') : 'success.main' }}
              />
            </ListItemButton>
          </Box>
        );
      })}
      {library && pages.length === 0 && <PagesHeading field={library} />}
      {library && pagesError && showRequired && <Typography role="alert" variant="caption" color="error" sx={{ px: 2 }}>{pagesError}</Typography>}
      {library && canEdit && (
        <Box sx={{ pt: 1 }}>
          <Button variant="outlined" fullWidth onClick={() => { closeNarrowNav(); setAddingPage('pick'); }}>+ Add page</Button>
        </Box>
      )}
    </Stack>
  );

  return (
    <IdContext.Provider value={idSource}>
    <TaxonomyContext.Provider value={saved.taxonomies ?? {}}>
    <ReferenceContext.Provider value={references}>
      <AssetContext.Provider value={assets}><DiagramContext.Provider value={diagrams}>
        <Box sx={stickyEditorShellSx}>
          <Stack direction="row" spacing={2} useFlexGap sx={{ ...stickyEditorBarSx, alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <Box>
              <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                {showNav && (
                  <IconButton
                    aria-label={navOpen ? 'Hide steps' : 'Show steps'}
                    title={navOpen ? 'Hide steps' : 'Show steps'}
                    aria-expanded={navOpen}
                    aria-controls="entry-steps"
                    onClick={() => (wide ? setNavOpenWide(o => !o) : setNavOpenNarrow(o => !o))}
                    sx={{ ml: -1 }}
                  >
                    {navOpen ? <MenuOpenIcon /> : <MenuIcon />}
                  </IconButton>
                )}
                <Typography variant="h4" component="h1">{title}</Typography>
                <Chip size="small" label={saved.contentType.title} />
                {saved.contentType.singleton && <Chip size="small" variant="outlined" color="primary" label="Singleton" />}
                <Chip size="small" color={stageColor(meta.workflowStage)} label={meta.stageName} />
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                Created by {meta.createdBy.name ?? 'a former member'} · <SaveState status={shownSaveStatus} onRetry={() => void saversRef.current.retry(translating)} />
                {meta.published.length > 0 && (
                  <> · Live in {meta.published.map(p => `${p.environment} (v${p.version})`).join(', ')}</>
                )}
                {upcoming[0] && (
                  <> · Scheduled: {scheduledActionLabel(upcoming[0].action, upcoming[0].environment)} {formatWhen(upcoming[0].at)}
                    {upcoming.length > 1 && ` and ${upcoming.length - 1} more`}</>
                )}
              </Typography>
            </Box>
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
              <ToggleButtonGroup size="small" exclusive value={view} aria-label="View" onChange={(_, v: EntryView | null) => v && chooseView(v)}>
                <ToggleButton value="form">Form</ToggleButton>
                <ToggleButton value="document" disabled={translating} title={translating ? 'Translations are edited in the form' : undefined}>Document</ToggleButton>
                {canUseFrontend && (
                  <ToggleButton value="frontend" disabled={translating} title={translating ? 'Translations are edited in the form' : undefined}>Frontend</ToggleButton>
                )}
              </ToggleButtonGroup>
              {siteUrl && view !== 'frontend' && (
                <Button variant="outlined" component="a" href={siteUrl} target="_blank" rel="noopener noreferrer" endIcon={<OpenInNewIcon />}>
                  Open on site
                </Button>
              )}
              {saved.locales.length > 1 && (
                <TextField
                  select
                  value={locale}
                  // Switch once everything is saved, so nothing is left behind unsaved.
                  disabled={shownSaveStatus !== 'saved'}
                  onChange={e => { setTranslationStatus('saved'); setLocale(e.target.value); setJump(null); }}
                  sx={{ minWidth: 160 }}
                  slotProps={{ htmlInput: { 'aria-label': 'Language' } }}
                >
                  {saved.locales.map(l => <MenuItem key={l.code} value={l.code}>{l.name}{l.code === saved.defaultLocale ? ' (default)' : ''}</MenuItem>)}
                </TextField>
              )}
              {meta.actions.transitions.map(t => (
                <Button key={t.to} variant={t.to === 'draft' ? 'outlined' : 'contained'} disabled={conflict} onClick={() => startTransition(t)}>
                  {t.label}
                </Button>
              ))}
              {(meta.actions.canPublish || meta.actions.canUnpublish) && (
                <Button variant="outlined" disabled={conflict} onClick={() => setPublishing(true)}>Publish</Button>
              )}
              {canManageReleases && (
                <Button variant="outlined" onClick={() => setAddingToRelease(true)}>Add to release…</Button>
              )}
              {meta.actions.canExport && (
                <ExportMenu
                  templateName={templateChoice.templates.loading ? null : exportTemplateId ? exportTemplate?.name ?? 'Template' : 'Default (all fields)'}
                  templateKind={exportTemplate?.kind}
                  localeName={exportLocale === saved.defaultLocale ? undefined : localeName(exportLocale)}
                  hint={view === 'document' ? 'Choose another template above the document.' : `Choose another template${saved.locales.length > 1 ? ' or language' : ''} in Preview.`}
                  onExport={format => void exportAs(format)}
                />
              )}
              {view === 'form' && <Button variant="outlined" onClick={() => setShowDocument(d => !d)}>{showDocument ? 'Hide document' : 'Preview'}</Button>}
              <Button variant="outlined" aria-haspopup="dialog" onClick={() => setShowHistory(true)}>History</Button>
              <Button variant="outlined" aria-haspopup="dialog" onClick={() => { incomingRefs.reload(); setShowReferences(true); }}>
                Where used{incomingRefs.data && incomingRefs.data.total > 0 ? ` (${incomingRefs.data.total})` : ''}
              </Button>
              {meta.actions.canDuplicate && (
                <Button variant="outlined" disabled={conflict || duplicating} onClick={() => void duplicate()}>
                  {duplicating ? 'Duplicating…' : 'Duplicate'}
                </Button>
              )}
              <EntryComments projectId={projectId} entryId={saved.id} fields={schema} initiallyOpen={searchParams.get('comments') === 'open'} />
              {library && meta.actions.canManageContentTypes && (
                <Button variant="outlined" disabled={conflict} onClick={() => setMakingType(true)}>Make content type…</Button>
              )}
              {meta.actions.canDelete && <Button variant="outlined" color="error" onClick={remove}>Delete</Button>}
            </Stack>
          </Stack>

          <Box sx={stickyEditorBodySx}>
          <Stack spacing={3}>
          <PresenceList people={presence.others} />
          {meta.actions.canEdit && presence.warning && <EditWarning warning={presence.warning} onEditAnyway={presence.editAnyway} />}
          {conflict && (
            <Alert severity="warning" action={<Button variant="outlined" color="inherit" onClick={() => onReload({ locale })}>Load their version</Button>} sx={{ alignItems: 'center' }}>
              Someone else saved this entry while you were editing, so your latest changes weren’t saved.
            </Alert>
          )}
          {dupNotice && (
            <Alert severity="info" onClose={() => setDupNotice(null)}>
              Duplicated as a new draft.
              {dupNotice.clearedUniqueFields && dupNotice.clearedUniqueFields.length > 0 && ` Unique fields cleared: ${dupNotice.clearedUniqueFields.join(', ')}.`}
              {dupNotice.droppedReferences ? ` ${dupNotice.droppedReferences} broken reference${dupNotice.droppedReferences === 1 ? ' was' : 's were'} removed.` : ''}
            </Alert>
          )}
          <ErrorText>{actionError}</ErrorText>
          {!meta.actions.canEdit && <Muted>You can view this entry but not change it.</Muted>}
          {meta.actions.canEdit && meta.workflowStage === 'approved' && !translating && <Muted>This entry is approved. Changing it returns it to draft.</Muted>}
          {saved.hiddenFields.length > 0 && (
            <Muted>This entry also has values for fields that were removed from the content type ({saved.hiddenFields.join(', ')}). They’re kept, but not shown.</Muted>
          )}

          <Box sx={{ display: 'flex', alignItems: 'flex-start' }}>
            {showNav && wide && (
              // On wide screens, a drawer docked beside the form or the document (open at first),
              // which stays in sight as the page scrolls; closing it gives them its room.
              <Box sx={{
                position: 'sticky', top: 0, flexShrink: 0, overflow: 'hidden', width: navOpen ? NAV_WIDTH + 24 : 0,
                transition: theme => theme.transitions.create('width', { duration: navOpen ? theme.transitions.duration.enteringScreen : theme.transitions.duration.leavingScreen }),
              }}>
                <Drawer variant="persistent" anchor="left" open={navOpen} slotProps={{ paper: { sx: {
                  position: 'relative', zIndex: 'auto', width: NAV_WIDTH, height: 'auto', maxHeight: stickyMaxHeight('editorSidebar'), overflowY: 'auto',
                  border: 1, borderColor: 'divider', borderRadius: 2.5, bgcolor: 'background.paper', p: 1.25,
                } } }}>
                  {stepsNav}
                </Drawer>
              </Box>
            )}

            {/* The form keeps a readable width on its own; side-by-side preview, document, and frontend views take the full width. */}
            <Stack spacing={3} sx={{ flex: 1, minWidth: 0, maxWidth: view === 'form' && !showDocument ? 1200 : undefined }}>
              {view === 'document' ? (
                <DocumentEditor
                  projectId={projectId}
                  contentTypeUid={saved.contentType.uid}
                  schema={schema}
                  values={values}
                  onChange={change}
                  errors={errors}
                  showRequired={showRequired}
                  disabled={!canEdit}
                  title={title}
                  choice={templateChoice}
                  formKey={formKey}
                  jump={jump}
                  onScrolledTo={scrolledTo}
                />
              ) : view === 'frontend' && saved.contentType.urlPattern ? (
                <FrontendEditor
                  entryId={saved.id}
                  contentTypeUid={saved.contentType.uid}
                  version={meta.version}
                  locale={locale}
                  urlPattern={saved.contentType.urlPattern}
                  environments={previewEnvs}
                  schema={schema}
                  values={values}
                  onChange={change}
                  errors={errors}
                  showRequired={showRequired}
                  disabled={!canEdit}
                  title={title}
                  formKey={formKey}
                />
              ) : showDocument ? (
                <ResizableSplit
                  storageKey="entry-preview"
                  desktopBreakpoint="lg"
                  defaultLeftPercent={50}
                  minLeftPercent={30}
                  maxLeftPercent={72}
                  ariaLabel="Resize document preview"
                  stickyRight
                  rightStickyTop={0}
                  left={formPane}
                  right={(
                    <DocumentPanel
                      projectId={projectId}
                      contentTypeUid={saved.contentType.uid}
                      schema={schema}
                      values={values}
                      translations={meta.translations}
                      locales={saved.locales}
                      defaultLocale={saved.defaultLocale}
                      title={title}
                      choice={templateChoice}
                      locale={previewLocale}
                      onLocale={setPreviewLocale}
                    />
                  )}
                />
              ) : formPane}
            </Stack>
          </Box>

          </Stack>
          </Box>

          {showNav && !wide && (
            <Drawer anchor="left" open={navOpen} onClose={closeNarrowNav} slotProps={{ paper: { sx: { width: NAV_WIDTH + 48, maxWidth: '85vw', p: 2 } } }}>
              {stepsNav}
            </Drawer>
          )}

          {/* Slides in over the page, which dims; a restore closes it, to show the values back. */}
          <Drawer
            anchor="right"
            open={showHistory}
            onClose={() => setShowHistory(false)}
            slotProps={{ paper: { role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'history-title', sx: { width: { xs: '100%', sm: 520 } } } }}
          >
            <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', px: 2, py: 1, borderBottom: 1, borderColor: 'divider' }}>
              <Typography id="history-title" variant="h6" component="h2">History</Typography>
              <IconButton aria-label="Close history" title="Close" onClick={() => setShowHistory(false)}><CloseIcon /></IconButton>
            </Stack>
            <Box sx={{ p: 2, overflowY: 'auto' }}>
              <EntryHistory
                key={meta.version} projectId={projectId} base={base} schema={schema} canRestore={canEdit}
                onRestore={v => { restore(v); setShowHistory(false); }}
                exports={<ExportList projectId={projectId} exports={exports} />}
              />
            </Box>
          </Drawer>

          <EntryReferencesDrawer
            open={showReferences}
            projectId={projectId}
            data={incomingRefs.data}
            loading={incomingRefs.loading}
            error={incomingRefs.error}
            onClose={() => setShowReferences(false)}
          />

          {incomingRefs.data && (
            <TrashReferenceWarningDialog
              open={confirmTrashRefs}
              projectId={projectId}
              title={meta.title}
              references={incomingRefs.data}
              busy={trashing}
              onCancel={() => setConfirmTrashRefs(false)}
              onConfirm={() => void doTrash()}
            />
          )}

          <PublishDialog
            open={publishing}
            projectId={projectId}
            entryId={saved.id}
            version={meta.version}
            published={meta.published}
            locales={saved.locales}
            defaultLocale={saved.defaultLocale}
            canPublish={meta.actions.canPublish}
            canUnpublish={meta.actions.canUnpublish}
            scheduled={upcoming}
            onPublish={publish}
            onUnpublish={unpublish}
            onSchedule={schedulePublishing}
            onCancelScheduled={cancelScheduled}
            onClose={() => setPublishing(false)}
          />

          {addingToRelease && (
            <AddToReleaseDialog
              open
              projectId={projectId}
              entryIds={[saved.id]}
              onClose={() => setAddingToRelease(false)}
            />
          )}

          {library && (
            <Dialog
              open={addingPage === 'pick'}
              title="Add a page"
              onClose={() => setAddingPage(false)}
              actions={<>
                {meta.actions.canCreateSections && <Button variant="text" onClick={() => setAddingPage('new')} sx={{ mr: 'auto' }}>New section…</Button>}
                <Button variant="outlined" onClick={() => setAddingPage(false)}>Cancel</Button>
              </>}
            >
              {library.blocks.length === 0 && (
                <Muted>{meta.actions.canCreateSections ? 'The team has no sections yet: make one with New section.' : 'The team has no sections yet. Team admins add them on the team’s page.'}</Muted>
              )}
              <Stack spacing={1}>
                {library.blocks.map(b => (
                  <ListItemButton key={b.uid} component="button" type="button" onClick={() => addPage(b.uid)}
                    aria-label={b.displayName} aria-describedby={b.helpText ? `section-${b.uid}-help` : undefined}
                    sx={{ display: 'block', textAlign: 'left', border: 1, borderColor: 'divider', borderRadius: 1 }}>
                    <Typography component="span" variant="body2" sx={{ display: 'block', fontWeight: 500 }}>{b.displayName}</Typography>
                    {b.helpText && <Typography component="span" id={`section-${b.uid}-help`} variant="caption" color="text.secondary" sx={{ display: 'block' }}>{b.helpText}</Typography>}
                  </ListItemButton>
                ))}
              </Stack>
            </Dialog>
          )}

          {makingType && (
            <FixedContentTypeDialog
              schema={schema}
              formLayout={saved.contentType.formLayout}
              values={values}
              defaultTitle={title === 'Untitled' ? saved.contentType.title : title}
              onClose={() => setMakingType(false)}
              onCreate={makeContentType}
            />
          )}

          {library && addingPage === 'new' && (
            <NewSectionDialog open onBack={() => setAddingPage('pick')} onClose={() => setAddingPage(false)} onCreate={createSection} />
          )}

          <TransitionDialog
            transition={pendingTransition}
            onCancel={() => setPendingTransition(null)}
            onConfirm={comment => {
              const t = pendingTransition!;
              setPendingTransition(null);
              void runTransition(t.to, comment);
            }}
          />

          <ExportNotice projectId={projectId} made={madeLatest} onClose={() => setMadeExport(null)} />

          {recounting && (
            <RecountIdsDialog
              open
              name={recounting.name}
              onClose={() => setRecounting(null)}
              onConfirm={mode => void recountIds(mode)}
            />
          )}
        </Box>
      </DiagramContext.Provider></AssetContext.Provider>
    </ReferenceContext.Provider>
    </TaxonomyContext.Provider>
    </IdContext.Provider>
  );
}

function PagesHeading({ field }: { field: BlocksField }) {
  return <Typography variant="overline" color="text.secondary" component="p" sx={{ px: 2, pt: 1.5 }}>{field.displayName}</Typography>;
}

// One page of a flexible document: the fields of its section, at `pages.<index>`.
function PageForm({ field, index, value, onChange, errors, disabled }: {
  field: BlocksField;
  index: number;
  value: EntryValues;
  onChange: (v: EntryValues) => void;
  errors: Record<string, string>;
  disabled: boolean;
}) {
  const def = field.blocks.find(b => b.uid === value[BLOCK_KEY]);
  const path = `${field.uid}.${index}`;
  if (!def) {
    return <Muted>This page’s section was removed from the team’s sections. What’s on it is kept, but remove the page before submitting or publishing.</Muted>;
  }
  return (
    <Stack spacing={2}>
      <Typography variant="caption" color="text.secondary">{def.displayName}{def.helpText ? `: ${def.helpText}` : ''}</Typography>
      <FormRenderer fields={def.fields} values={value} onChange={onChange} errors={errors} disabled={disabled} pathPrefix={path} />
      {errors[path] && <Typography role="alert" variant="caption" color="error">{errors[path]}</Typography>}
    </Stack>
  );
}

function SaveState({ status, onRetry }: { status: SaveStatus; onRetry: () => void }) {
  const pres = saveStatusPresentation(status);
  const color = pres.tone === 'success' ? 'success.main' : pres.tone === 'error' ? 'error.main' : pres.tone === 'warning' ? 'warning.main' : 'info.main';
  return (
    <Box component="span" role="status" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, color, fontWeight: 500, verticalAlign: 'middle' }}>
      {pres.icon === 'check' && <CheckCircleOutlineIcon sx={{ fontSize: 15 }} aria-hidden="true" />}
      {pres.icon === 'pending' && <EditOutlinedIcon sx={{ fontSize: 15 }} aria-hidden="true" />}
      {pres.icon === 'spinner' && <CircularProgress size={12} color="inherit" aria-hidden="true" />}
      {pres.icon === 'error' && <ErrorOutlineIcon sx={{ fontSize: 15 }} aria-hidden="true" />}
      <span>{pres.label}</span>
      {status === 'error' && <Button variant="text" size="small" onClick={onRetry} sx={{ ml: 0.5, py: 0, minWidth: 0 }}>Try again</Button>}
    </Box>
  );
}

function TransitionDialog({ transition, onCancel, onConfirm }: {
  transition: EntryActions['transitions'][number] | null;
  onCancel: () => void;
  onConfirm: (comment: string) => void;
}) {
  const [comment, setComment] = useState('');
  return (
    <Dialog
      open={transition !== null}
      title={transition?.label ?? ''}
      onClose={onCancel}
      actions={
        <>
          <Button variant="outlined" onClick={onCancel}>Cancel</Button>
          <Button variant="contained" onClick={() => { onConfirm(comment); setComment(''); }}>{transition?.label}</Button>
        </>
      }
    >
      <TextField
        label="Comment (optional)"
        multiline
        minRows={3}
        fullWidth
        value={comment}
        onChange={e => setComment(e.target.value)}
        slotProps={{ htmlInput: { maxLength: 1000 } }}
      />
    </Dialog>
  );
}

function describeVersion(v: EntryVersion, stages: readonly CustomStage[]): string {
  switch (v.reason) {
    case 'created': return 'Created';
    case 'updated': return 'Edited';
    case 'restored': return `Restored version ${v.restoredFrom}`;
    case 'workflow': return v.transition ? `${stageLabel(v.transition.from, stages)} → ${stageLabel(v.transition.to, stages)}` : 'Workflow';
    case 'moved': return 'Fields moved in the content type';
    case 'ids_recounted': return 'IDs recounted';
    case 'ids_assigned': return 'IDs numbered by a content model change';
    case 'restored_from_trash': return 'Restored from the Trash';
    case 'duplicated': return 'Duplicated from another entry';
  }
}

// The history drawer's content: the entry's versions (to view and restore) and, under
// them, its exports.
function EntryHistory({ projectId, base, schema, canRestore, onRestore, exports }: {
  projectId: string;
  base: string;
  schema: FieldDef[];
  canRestore: boolean;
  onRestore: (v: EntryVersionDetail) => void;
  exports: ReactNode;
}) {
  const versions = useApi<EntryVersion[]>(`${base}/versions`);
  const workflow = useApi<WorkflowPage>(`/projects/${projectId}/workflow`);
  const [viewing, setViewing] = useState<number | null>(null);
  const [versionTab, setVersionTab] = useState<'changes' | 'values'>('changes');
  const detail = useApi<EntryVersionDetail>(viewing === null ? null : `${base}/versions/${viewing}`);
  const shown = detail.data?.version === viewing ? detail.data : null;   // not the previous one while loading
  const latest = versions.data?.[0]?.version;
  const subheading = (text: string, first = false) => (
    <Typography variant="subtitle2" component="h3" sx={{ mt: first ? 0 : 3, mb: 0.5 }}>{text}</Typography>
  );

  return (
    <Box>
      {subheading('Versions', true)}
      {versions.loading && <Loading />}
      <ErrorText>{versions.error}</ErrorText>
      <List disablePadding aria-label="Versions">
        {versions.data?.map(v => (
          <ListItem key={v.version} divider disableGutters sx={{ alignItems: 'flex-start', justifyContent: 'space-between', gap: 2 }}>
            <Box>
              <Typography component="span" variant="body2" sx={{ fontWeight: 500 }}>Version {v.version}</Typography>{' '}
              <Typography component="span" variant="body2" color="text.secondary">{describeVersion(v, workflow.data?.stages ?? [])} by {v.createdBy.name ?? 'a former member'}</Typography>
              {v.comment && <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>“{v.comment}”</Typography>}
            </Box>
            <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', flexShrink: 0 }}>
              <Typography component="time" variant="body2" color="text.secondary" dateTime={v.updatedAt}>{new Date(v.updatedAt).toLocaleString()}</Typography>
              {v.version !== latest && v.reason !== 'workflow' && (
                <Button variant="outlined" size="small" onClick={() => { setViewing(v.version); setVersionTab('changes'); }}>View</Button>
              )}
            </Stack>
          </ListItem>
        ))}
      </List>

      {subheading('Exports')}
      {exports}

      <Dialog
        open={viewing !== null}
        title={`Version ${viewing}`}
        maxWidth="md"
        onClose={() => setViewing(null)}
        actions={
          <>
            <Button variant="outlined" onClick={() => setViewing(null)}>Close</Button>
            {canRestore && (
              <Button variant="contained" disabled={!shown} onClick={() => { onRestore(shown!); setViewing(null); }}>Restore this version</Button>
            )}
          </>
        }
      >
        <Tabs tabs={[{ id: 'changes', label: 'Changes' }, { id: 'values', label: 'Values' }]} active={versionTab} onChange={setVersionTab} />
        {versionTab === 'changes' && viewing !== null && <VersionChanges base={base} version={viewing} versions={versions.data ?? []} />}
        {versionTab === 'values' && detail.loading && <Loading />}
        {versionTab === 'values' && <ErrorText>{detail.error}</ErrorText>}
        {versionTab === 'values' && shown && (
          // pathPrefix keeps its input ids apart from the editor's.
          <FormRenderer fields={schema} values={{ ...initialValues(schema), ...shown.fields }} onChange={() => {}} disabled pathPrefix="version" />
        )}
      </Dialog>
    </Box>
  );
}