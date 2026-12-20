import { useState, type SubmitEvent } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Card, ErrorText, Muted, Tabs } from '../../components/ui';
import type { ContentType } from '../../types/api';
import { useApi } from '../../utils/useApi';

type ExplorerMode = 'rest' | 'sync' | 'graphql';

interface RunResult {
  status: number;
  ms: number;
  url: string;
  body: string;
}

const codeBox = {
  fontFamily: 'monospace',
  fontSize: '0.82rem',
  bgcolor: 'action.hover',
  color: 'text.primary',
  p: 1.5,
  borderRadius: 1,
  overflow: 'auto',
  maxHeight: 380,
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
  m: 0,
} as const;

const camel = (uid: string) => {
  const parts = uid.split('_').filter(Boolean);
  if (!parts.length) return uid;
  return parts[0] + parts.slice(1).map(p => p[0]!.toUpperCase() + p.slice(1)).join('');
};

// Interactive Delivery API & GraphQL explorer. The pasted delivery token stays in
// component state only and is never stored in localStorage or sent to the management API.
export function ApiExplorerCard({ projectId }: { projectId: string }) {
  const contentTypes = useApi<ContentType[]>(`/projects/${projectId}/content-types`);
  const [mode, setMode] = useState<ExplorerMode>('rest');
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);

  // REST state
  const [ctUid, setCtUid] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [projMode, setProjMode] = useState<'none' | 'only' | 'except'>('none');
  const [projFields, setProjFields] = useState('');
  const [locale, setLocale] = useState('');
  const [limit, setLimit] = useState('10');

  // Sync state
  const [syncMode, setSyncMode] = useState<'initial' | 'delta'>('initial');
  const [syncCt, setSyncCt] = useState('');
  const [syncTokenInput, setSyncTokenInput] = useState('');
  const [syncLimit, setSyncLimit] = useState('50');
  const [lastSyncToken, setLastSyncToken] = useState('');

  // GraphQL state
  const [gqlQuery, setGqlQuery] = useState('{\n  defaultLocale\n  locales { code name }\n}');
  const [gqlVars, setGqlVars] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<RunResult | null>(null);

  const cts = contentTypes.data ?? [];
  const selectedCt = ctUid || cts[0]?.uid || '';

  async function execute(url: string, init: RequestInit) {
    setError('');
    setBusy(true);
    const start = performance.now();
    try {
      const res = await fetch(url, {
        ...init,
        headers: {
          Authorization: `Bearer ${token.trim()}`,
          ...(init.headers ?? {}),
        },
      });
      const text = await res.text();
      let formatted = text;
      try {
        const parsed = JSON.parse(text) as Record<string, unknown>;
        formatted = JSON.stringify(parsed, null, 2);
        if (typeof parsed.syncToken === 'string') setLastSyncToken(parsed.syncToken);
      } catch {
        // Keep raw text when not JSON
      }
      setResult({ status: res.status, ms: Math.round(performance.now() - start), url, body: formatted });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  }

  async function runRest(e: SubmitEvent) {
    e.preventDefault();
    if (!selectedCt) { setError('Create a content type first.'); return; }
    const params = new URLSearchParams();
    if (searchQ.trim()) params.set('q', searchQ.trim());
    if (projMode === 'only' && projFields.trim()) params.set('only', projFields.trim());
    if (projMode === 'except' && projFields.trim()) params.set('except', projFields.trim());
    if (locale.trim()) params.set('locale', locale.trim());
    if (limit.trim()) params.set('limit', limit.trim());
    const qs = params.toString();
    const url = `/v1/delivery/content-types/${encodeURIComponent(selectedCt)}/entries${qs ? `?${qs}` : ''}`;
    await execute(url, { method: 'GET' });
  }

  async function runSync(e: SubmitEvent) {
    e.preventDefault();
    const params = new URLSearchParams();
    if (syncMode === 'initial') {
      params.set('initial', 'true');
      if (syncCt) params.set('contentType', syncCt);
    } else {
      if (!syncTokenInput.trim()) { setError('Paste a syncToken from an initial sync.'); return; }
      params.set('syncToken', syncTokenInput.trim());
    }
    if (syncLimit.trim()) params.set('limit', syncLimit.trim());
    await execute(`/v1/delivery/sync?${params.toString()}`, { method: 'GET' });
  }

  async function runGraphql(e: SubmitEvent) {
    e.preventDefault();
    let variables: Record<string, unknown> | undefined;
    if (gqlVars.trim()) {
      try {
        variables = JSON.parse(gqlVars) as Record<string, unknown>;
      } catch {
        setError('Variables must be valid JSON.');
        return;
      }
    }
    await execute('/v1/delivery/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: gqlQuery, ...(variables && { variables }) }),
    });
  }

  function applySampleList() {
    const uid = selectedCt || 'article';
    const fieldName = `${camel(uid)}List`;
    setGqlQuery(`{\n  ${fieldName}(limit: 5) {\n    total\n    items {\n      id\n      title\n      publishedAt\n    }\n  }\n}`);
    setGqlVars('');
  }

  return (
    <Card title="API Explorer">
      <Muted>
        Test Delivery REST queries (<code>?q=</code>, <code>?only=</code>, <code>?except=</code>), Sync / Delta cursors,
        and GraphQL queries against your published content. Paste a delivery token (<code>gdt_…</code>) below — it is kept
        in memory only for this session and never saved.
      </Muted>

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 2, alignItems: { sm: 'center' } }}>
        <TextField
          label="Delivery token"
          type={showToken ? 'text' : 'password'}
          value={token}
          onChange={e => setToken(e.target.value)}
          placeholder="gdt_…"
          size="small"
          fullWidth
          slotProps={{ htmlInput: { autoComplete: 'off' } }}
        />
        <Button variant="outlined" size="small" onClick={() => setShowToken(s => !s)} sx={{ flexShrink: 0 }}>
          {showToken ? 'Hide' : 'Show'}
        </Button>
      </Stack>

      <Box sx={{ mt: 2 }}>
        <Tabs<ExplorerMode>
          active={mode}
          onChange={setMode}
          tabs={[
            { id: 'rest', label: 'REST entries' },
            { id: 'sync', label: 'Sync / Delta' },
            { id: 'graphql', label: 'GraphQL' },
          ]}
        />
      </Box>

      {mode === 'rest' && (
        <Stack component="form" onSubmit={e => void runRest(e)} spacing={2} sx={{ mt: 2 }}>
          <Stack direction="row" spacing={2} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <TextField
              select
              label="Content type"
              value={selectedCt}
              onChange={e => setCtUid(e.target.value)}
              size="small"
              slotProps={{ inputLabel: { shrink: true } }}
              sx={{ minWidth: 180 }}
            >
              {cts.map(ct => <MenuItem key={ct.uid} value={ct.uid}>{ct.title} ({ct.uid})</MenuItem>)}
            </TextField>
            <TextField
              label="Search (q)"
              value={searchQ}
              onChange={e => setSearchQ(e.target.value)}
              placeholder="keyword…"
              size="small"
            />
            <TextField
              select
              label="Field projection"
              value={projMode}
              onChange={e => setProjMode(e.target.value as 'none' | 'only' | 'except')}
              size="small"
              sx={{ minWidth: 140 }}
            >
              <MenuItem value="none">All fields</MenuItem>
              <MenuItem value="only">only</MenuItem>
              <MenuItem value="except">except</MenuItem>
            </TextField>
            {projMode !== 'none' && (
              <TextField
                label={projMode === 'only' ? 'Only fields (comma-separated)' : 'Except fields (comma-separated)'}
                value={projFields}
                onChange={e => setProjFields(e.target.value)}
                placeholder="title,price"
                size="small"
                sx={{ minWidth: 220 }}
              />
            )}
            <TextField
              label="Locale"
              value={locale}
              onChange={e => setLocale(e.target.value)}
              placeholder="en-us"
              size="small"
              sx={{ width: 110 }}
            />
            <TextField
              label="Limit"
              type="number"
              value={limit}
              onChange={e => setLimit(e.target.value)}
              size="small"
              sx={{ width: 90 }}
              slotProps={{ htmlInput: { min: 1, max: 100 } }}
            />
          </Stack>
          <Box>
            <Button type="submit" variant="contained" disabled={busy || !token.trim() || !selectedCt}>
              {busy ? 'Running…' : 'Run REST request'}
            </Button>
          </Box>
        </Stack>
      )}

      {mode === 'sync' && (
        <Stack component="form" onSubmit={e => void runSync(e)} spacing={2} sx={{ mt: 2 }}>
          <Stack direction="row" spacing={2} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
            <TextField
              select
              label="Sync mode"
              value={syncMode}
              onChange={e => setSyncMode(e.target.value as 'initial' | 'delta')}
              size="small"
              sx={{ minWidth: 180 }}
            >
              <MenuItem value="initial">Initial sync (?initial=true)</MenuItem>
              <MenuItem value="delta">Incremental delta (?syncToken=)</MenuItem>
            </TextField>
            {syncMode === 'initial' && (
              <TextField
                select
                label="Content type (optional)"
                value={syncCt}
                onChange={e => setSyncCt(e.target.value)}
                size="small"
                sx={{ minWidth: 180 }}
              >
                <MenuItem value="">All content types</MenuItem>
                {cts.map(ct => <MenuItem key={ct.uid} value={ct.uid}>{ct.title} ({ct.uid})</MenuItem>)}
              </TextField>
            )}
            <TextField
              label="Limit"
              type="number"
              value={syncLimit}
              onChange={e => setSyncLimit(e.target.value)}
              size="small"
              sx={{ width: 90 }}
              slotProps={{ htmlInput: { min: 1, max: 100 } }}
            />
          </Stack>
          {syncMode === 'delta' && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'center' } }}>
              <TextField
                label="syncToken"
                value={syncTokenInput}
                onChange={e => setSyncTokenInput(e.target.value)}
                placeholder="Paste syncToken from initial sync…"
                size="small"
                fullWidth
              />
              {lastSyncToken && (
                <Button variant="outlined" size="small" onClick={() => setSyncTokenInput(lastSyncToken)} sx={{ flexShrink: 0 }}>
                  Use last syncToken
                </Button>
              )}
            </Stack>
          )}
          <Box>
            <Button type="submit" variant="contained" disabled={busy || !token.trim()}>
              {busy ? 'Syncing…' : 'Run sync'}
            </Button>
          </Box>
        </Stack>
      )}

      {mode === 'graphql' && (
        <Stack component="form" onSubmit={e => void runGraphql(e)} spacing={2} sx={{ mt: 2 }}>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <Button size="small" variant="outlined" onClick={applySampleList}>
              Sample: List {selectedCt || 'entries'}
            </Button>
            <Button size="small" variant="outlined" onClick={() => { setGqlQuery('{\n  defaultLocale\n  locales { code name fallback }\n}'); setGqlVars(''); }}>
              Sample: Locales
            </Button>
            <Button size="small" variant="outlined" onClick={() => { setGqlQuery('{\n  __schema {\n    queryType { fields { name description } }\n  }\n}'); setGqlVars(''); }}>
              Sample: Schema fields
            </Button>
          </Stack>
          <TextField
            label="GraphQL query"
            value={gqlQuery}
            onChange={e => setGqlQuery(e.target.value)}
            multiline
            minRows={6}
            fullWidth
            slotProps={{ htmlInput: { style: { fontFamily: 'monospace', fontSize: '0.85rem' } } }}
          />
          <TextField
            label="Variables JSON (optional)"
            value={gqlVars}
            onChange={e => setGqlVars(e.target.value)}
            placeholder='{"limit": 5}'
            multiline
            minRows={2}
            fullWidth
            slotProps={{ htmlInput: { style: { fontFamily: 'monospace', fontSize: '0.85rem' } } }}
          />
          <Box>
            <Button type="submit" variant="contained" disabled={busy || !token.trim() || !gqlQuery.trim()}>
              {busy ? 'Running…' : 'Run GraphQL query'}
            </Button>
          </Box>
        </Stack>
      )}

      {error && <Alert severity="error" sx={{ mt: 2 }}><ErrorText>{error}</ErrorText></Alert>}

      {result && (
        <Box sx={{ mt: 2 }}>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', mb: 1, flexWrap: 'wrap' }}>
            <Chip
              size="small"
              color={result.status >= 200 && result.status < 300 ? 'success' : 'error'}
              label={`HTTP ${result.status}`}
            />
            <Typography variant="caption" color="text.secondary">{result.ms} ms</Typography>
            <Typography component="code" variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>
              {result.url}
            </Typography>
          </Stack>
          <Box component="pre" aria-label="API Explorer response" sx={codeBox}>
            {result.body}
          </Box>
        </Box>
      )}
    </Card>
  );
}
