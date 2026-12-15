import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  buildEntryValidator,
  entryErrors,
  formatValue,
  initialValues,
  isFilled,
  translatableFields,
  type EntryValues,
  type FieldDef,
} from '@opencms/shared';
import { FormRenderer } from '../../components/form/FormRenderer';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { Card, Muted } from '../../components/ui';
import type { Entry } from '../../types/api';
import { ApiError, api, errorCode } from '../../utils/api';
import { Autosaver, type SaveStatus } from '../../utils/autosaver';
import type { EntrySavers } from '../../utils/entrySavers';

const AUTOSAVE_DELAY_MS = 1200;

// One locale's translation of an entry: its translatable fields, saved through
// /translations/:locale. Shares the entry's version with the main form (only one of
// the two is shown at a time). An untranslated field shows what readers get instead.
export function TranslationEditor({ base, locale, localeName, defaultName, schema, entry, canEdit, versionRef, saversRef, onSaved, onStatus }: {
  base: string;                       // /projects/:id/entries/:entryId
  locale: string;
  localeName: string;
  defaultName: string;
  schema: FieldDef[];                 // resolved
  entry: Entry;                       // for the default values and the saved translation
  canEdit: boolean;
  versionRef: RefObject<number>;      // the entry's version, shared with the main form
  saversRef: RefObject<EntrySavers>;  // the editor's savers: this form's is the translation one
  onSaved: (e: Entry) => void;
  onStatus: (s: SaveStatus) => void;
}) {
  const fields = useMemo(() => translatableFields(schema), [schema]);
  // Read once: `entry` is replaced after every save, and re-reading it would restart the saver.
  const [initial] = useState<EntryValues>(() => ({ ...initialValues(fields), ...entry.translations[locale] }));
  const [values, setValues] = useState<EntryValues>(initial);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const draft = useMemo(() => buildEntryValidator(fields, {}, { partial: true }), [fields]);
  const errors = useMemo(() => {
    const r = draft.safeParse(values);
    return { ...(r.success ? {} : entryErrors(r.error)), ...serverErrors };
  }, [draft, values, serverErrors]);

  const onSavedRef = useRef(onSaved);
  const onStatusRef = useRef(onStatus);
  useEffect(() => { onSavedRef.current = onSaved; onStatusRef.current = onStatus; }, [onSaved, onStatus]);

  const saverRef = useRef<Autosaver<EntryValues> | null>(null);
  useEffect(() => {
    const saver = new Autosaver<EntryValues>(initial, {
      delayMs: AUTOSAVE_DELAY_MS,
      canSave: v => draft.safeParse(v).success,
      isConflict: err => errorCode(err) === 'stale_version',
      onStatus: (s, err) => {
        onStatusRef.current(s);
        if (s === 'error' && errorCode(err) === 'invalid_entry') setServerErrors(((err as ApiError).details as { errors: Record<string, string> }).errors);
      },
      save: async v => onSavedRef.current(await api<Entry>(`${base}/translations/${locale}`, 'PUT', { fields: v, version: versionRef.current })),
    });
    saverRef.current = saver;
    const savers = saversRef.current;
    savers.translation = saver;
    return () => {
      if (savers.translation === saver) savers.translation = null;
      saver.dispose();   // saves a pending change when switching language
    };
  }, [base, locale, initial, draft, versionRef, saversRef]);

  const change = (next: EntryValues) => {
    setValues(next);
    setServerErrors({});
    saverRef.current?.update(next);
  };

  const shared = schema.filter(f => !f.localized);
  return (
    <Card title={`${localeName} translation`}>
      {fields.length === 0 ? (
        <Muted>This content type has no translatable fields. Mark fields as translatable in the content model.</Muted>
      ) : (
        <Stack spacing={2.5}>
          {fields.map(f => (
            <Stack key={f.uid} spacing={0.5}>
              {/* Never required here: an empty translation falls back. */}
              <FormRenderer fields={[{ ...f, required: false }]} values={values} onChange={change} errors={errors} disabled={!canEdit} />
              {!isFilled(values[f.uid]) && (
                <Typography variant="caption" component="p" color="warning.main">
                  Not translated: readers in {localeName} see the {defaultName} value
                  {isFilled(entry.fields[f.uid]) ? <> “{preview(formatValue(entry.fields[f.uid], f))}”</> : ' (empty)'}.
                </Typography>
              )}
            </Stack>
          ))}
        </Stack>
      )}
      {shared.length > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 3, pt: 2, borderTop: 1, borderColor: 'divider' }}>
          The same in every language (edit in {defaultName}): {shared.map(f => f.displayName).join(', ')}.
        </Typography>
      )}
    </Card>
  );
}

const preview = (s: string) => (s.length > 80 ? `${s.slice(0, 79)}…` : s);