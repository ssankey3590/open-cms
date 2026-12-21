import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  isPreviewMessage,
  originOf,
  resolveEntryUrl,
  type EntryValues,
  type FieldDef,
  type PreviewOutgoingMessage,
} from '@opencms/shared';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import RefreshIcon from '@mui/icons-material/Refresh';
import { ResizableSplit } from '../../components/ResizableSplit';
import { Muted } from '../../components/ui';
import type { Environment } from '../../types/api';
import { stickyMaxHeight, stickyTopFor } from '../../utils/stickyLayout';
import { FieldPanel, PathList } from './DocumentEditor';

type PreviewWidth = 'desktop' | 'tablet' | 'mobile';
const WIDTH_SX: Record<PreviewWidth, string> = { desktop: '100%', tablet: '768px', mobile: '390px' };

// The entry editor's Frontend view (docs/design.md §5 "Frontend"): embeds the project's
// website at the entry's resolved URL and talks over `postMessage` (origin-checked against
// the environment's Site URL). Clicking any `[data-path="…"]` element on the site sends
// `{ type: 'opencms:select', path }` and opens that field in the side panel; edits push
// `{ type: 'opencms:update', entry }` back to the site immediately.
export function FrontendEditor({ entryId, contentTypeUid, version, locale, urlPattern, environments, schema, values, onChange, errors, showRequired, disabled, title, formKey }: {
  entryId: string;
  contentTypeUid: string;
  version: number;
  locale: string;
  urlPattern: string;
  environments: Environment[];
  schema: FieldDef[];
  values: EntryValues;
  onChange: (values: EntryValues) => void;
  errors: Record<string, string>;
  showRequired: boolean;
  disabled: boolean;
  title: string;
  formKey: number;
}) {
  const [envUid, setEnvUid] = useState(environments[0]?.uid ?? '');
  const [width, setWidth] = useState<PreviewWidth>('desktop');
  const [reloadCount, setReloadCount] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const shownValues = useDeferredValue(values);

  const env = environments.find(e => e.uid === envUid) ?? environments[0];
  const baseUrl = env?.baseUrl ?? null;
  const expectedOrigin = useMemo(() => (baseUrl ? originOf(baseUrl) : null), [baseUrl]);
  const url = useMemo(
    () => resolveEntryUrl(baseUrl, urlPattern, { id: entryId, uid: contentTypeUid, locale, fields: shownValues }),
    [baseUrl, urlPattern, entryId, contentTypeUid, locale, shownValues],
  );

  const postToSite = useCallback((message: PreviewOutgoingMessage) => {
    if (!expectedOrigin) return;
    iframeRef.current?.contentWindow?.postMessage(message, expectedOrigin);
  }, [expectedOrigin]);

  const sendUpdate = useCallback(() => {
    postToSite({
      type: 'opencms:update',
      entry: { id: entryId, contentType: contentTypeUid, title, version, locale, fields: shownValues },
    });
  }, [postToSite, entryId, contentTypeUid, title, version, locale, shownValues]);

  // Listen for opencms:ready and opencms:select from the embedded site's exact origin.
  useEffect(() => {
    if (!expectedOrigin) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== expectedOrigin) return;
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;
      const msg = isPreviewMessage(event.data);
      if (!msg) return;
      if (msg.type === 'opencms:ready') {
        setConnected(true);
        sendUpdate();
        postToSite({ type: 'opencms:highlight', path: selected });
      } else if (msg.type === 'opencms:select') {
        setSelected(msg.path);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [expectedOrigin, sendUpdate, postToSite, selected]);

  // Push live draft updates whenever values, title, or locale change while connected.
  useEffect(() => {
    if (connected) sendUpdate();
  }, [connected, sendUpdate]);

  // Push highlight updates whenever the selected field changes.
  useEffect(() => {
    if (connected) postToSite({ type: 'opencms:highlight', path: selected });
  }, [connected, postToSite, selected]);

  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
        <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField
            select
            size="small"
            label="Environment"
            value={env?.uid ?? ''}
            onChange={e => { setEnvUid(e.target.value); setConnected(false); }}
            sx={{ minWidth: 180 }}
          >
            {environments.map(e => <MenuItem key={e.uid} value={e.uid}>{e.name}</MenuItem>)}
          </TextField>
          <ToggleButtonGroup size="small" exclusive value={width} aria-label="Preview width" onChange={(_, v: PreviewWidth | null) => v && setWidth(v)}>
            <ToggleButton value="desktop">Desktop</ToggleButton>
            <ToggleButton value="tablet">Tablet</ToggleButton>
            <ToggleButton value="mobile">Mobile</ToggleButton>
          </ToggleButtonGroup>
          <Button size="small" variant="outlined" startIcon={<RefreshIcon />} disabled={!url} onClick={() => { setConnected(false); setReloadCount(c => c + 1); }}>
            Reload
          </Button>
          {url && (
            <Button size="small" variant="outlined" component="a" href={url} target="_blank" rel="noopener noreferrer" endIcon={<OpenInNewIcon />}>
              Open on site
            </Button>
          )}
        </Stack>
        <Chip
          size="small"
          color={connected ? 'success' : 'default'}
          variant={connected ? 'filled' : 'outlined'}
          label={connected ? 'Live bridge connected' : 'Waiting for site bridge'}
        />
      </Stack>

      <ResizableSplit
        storageKey="frontend-editor"
        desktopBreakpoint="md"
        defaultLeftPercent={66}
        minLeftPercent={35}
        maxLeftPercent={78}
        ariaLabel="Resize frontend preview"
        stickyRight
        rightStickyTop={stickyTopFor('editorSidebar')}
        left={(
          <Paper variant="outlined" sx={{ borderRadius: 2.5, overflow: 'hidden', bgcolor: 'action.hover', display: 'flex', justifyContent: 'center', minHeight: 680 }}>
            {url ? (
              <Box
                key={`${url}:${reloadCount}`}
                ref={iframeRef}
                component="iframe"
                src={url}
                title={`Frontend preview (${env?.name ?? ''})`}
                sx={{ width: WIDTH_SX[width], maxWidth: '100%', height: 'calc(100vh - 220px)', minHeight: 680, border: 0, bgcolor: 'background.paper', transition: 'width 150ms' }}
              />
            ) : (
              <Stack spacing={1} sx={{ p: 4, alignItems: 'center', justifyContent: 'center', textAlign: 'center', maxWidth: 420 }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 500 }}>Preview URL can’t be built yet</Typography>
                <Muted>
                  Fill in the fields used in this content type’s URL pattern (<code>{urlPattern}</code>) to load the site here.
                </Muted>
              </Stack>
            )}
          </Paper>
        )}
        right={(
          <Paper component="aside" aria-label={selected ? 'Edit field' : 'Frontend preview'} variant="outlined"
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
                <Box>
                  <Typography variant="subtitle2" component="h2" sx={{ mb: 0.5 }}>Fields</Typography>
                  <Muted>Click a marked element on the site, or pick a field here to edit it live.</Muted>
                  <PathList schema={schema} values={values} paths={schema.map(f => f.uid)} onSelect={setSelected} />
                </Box>
                {!connected && (
                  <Muted>
                    Tip: have your site post <code>{`{ type: 'opencms:ready' }`}</code> on load and <code>{`{ type: 'opencms:select', path }`}</code> when a <code>[data-path]</code> element is clicked to enable click-to-edit and live draft updates.
                  </Muted>
                )}
              </Stack>
            )}
          </Paper>
        )}
      />
    </Stack>
  );
}
