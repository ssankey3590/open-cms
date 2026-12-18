import { useCallback, useEffect, useState } from 'react';
import {
  AUDIT_ACTION_GROUPS,
  AUDIT_PAGE_DEFAULT,
  AUDIT_SCOPES,
  AUDIT_TARGET_TYPES,
  type AuditExportFormat,
  type AuditScope,
} from '@opencms/shared';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import SearchIcon from '@mui/icons-material/Search';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import InputAdornment from '@mui/material/InputAdornment';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Card, ErrorText, Loading, Muted } from './ui';
import type { AuditEntry, OrgAuditResponse, ProjectMember, User } from '../types/api';
import { describeAudit } from '../utils/auditDescribe';
import { useApi } from '../utils/useApi';
import { useDebounced } from '../utils/useDebounced';

const SCOPE_LABELS: Record<AuditScope, string> = {
  all: 'All scopes',
  org: 'Organization',
  team: 'Teams',
  project: 'Projects',
};

type AuditLogViewerProps =
  | { mode: 'project'; projectId: string }
  | { mode: 'org' };

export function AuditLogViewer(props: AuditLogViewerProps) {
  const isOrg = props.mode === 'org';
  const basePath = isOrg ? '/api/audit' : `/api/projects/${props.projectId}/audit`;

  const members = useApi<ProjectMember[]>(isOrg ? null : `/projects/${props.projectId}/members`);
  const directory = useApi<User[]>(isOrg ? '/users/directory' : null);
  const actors: { id: string; name: string }[] = isOrg
    ? (directory.data ?? []).map(u => ({ id: u.id, name: u.name }))
    : (members.data ?? []).map(m => ({ id: m.user.id, name: m.user.name }));

  const [scope, setScope] = useState<AuditScope>('all');
  const [action, setAction] = useState('');
  const [actorId, setActorId] = useState('');
  const [targetType, setTargetType] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 300);

  const [items, setItems] = useState<AuditEntry[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<AuditExportFormat | null>(null);

  const buildParams = useCallback((before?: string | null) => {
    const p = new URLSearchParams();
    if (isOrg && scope !== 'all') p.set('scope', scope);
    if (action) p.set('action', action);
    if (actorId) p.set('actorId', actorId);
    if (targetType) p.set('targetType', targetType);
    if (fromDate) p.set('from', `${fromDate}T00:00:00.000Z`);
    if (toDate) p.set('to', `${toDate}T23:59:59.999Z`);
    if (q) p.set('q', q);
    if (before) p.set('before', before);
    p.set('limit', String(AUDIT_PAGE_DEFAULT));
    return p;
  }, [isOrg, scope, action, actorId, targetType, fromDate, toDate, q]);

  const loadAuditPage = useCallback(async (before: string | null) => {
    const res = await fetch(`${basePath}?${buildParams(before)}`, { credentials: 'include' });
    if (!res.ok) {
      const body = await res.json().catch(() => null) as { error?: string } | null;
      throw new Error(body?.error || `Request failed (${res.status})`);
    }
    if (isOrg) {
      return await res.json() as OrgAuditResponse;
    }
    const data = await res.json() as AuditEntry[];
    const more = res.headers.get('X-Has-More') === 'true';
    const cursor = res.headers.get('X-Next-Before') || (data.length ? data[data.length - 1]!.createdAt : null);
    return { items: data, hasMore: more, nextBefore: more ? cursor : null };
  }, [basePath, buildParams, isOrg]);

  useEffect(() => {
    let cancelled = false;
    loadAuditPage(null)
      .then(data => {
        if (cancelled) return;
        setItems(data.items);
        setHasMore(data.hasMore);
        setNextBefore(data.nextBefore);
        setError(null);
      })
      .catch(err => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load audit log');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [loadAuditPage]);

  async function handleLoadMore() {
    if (!nextBefore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const data = await loadAuditPage(nextBefore);
      setItems(prev => [...prev, ...data.items]);
      setHasMore(data.hasMore);
      setNextBefore(data.nextBefore);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load more events');
    } finally {
      setLoadingMore(false);
    }
  }

  const hasFilters = Boolean((isOrg && scope !== 'all') || action || actorId || targetType || fromDate || toDate || search);
  const clearFilters = () => {
    setScope('all');
    setAction('');
    setActorId('');
    setTargetType('');
    setFromDate('');
    setToDate('');
    setSearch('');
  };

  async function handleExport(format: AuditExportFormat) {
    setExporting(format);
    setError(null);
    try {
      const params = buildParams(null);
      params.delete('limit');
      params.set('format', format);
      const res = await fetch(`${basePath}/export?${params}`, { credentials: 'include' });
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { error?: string } | null;
        throw new Error(body?.error || `Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') ?? '';
      const match = /filename="([^"]+)"/.exec(cd);
      const filename = match?.[1] || `audit-log.${format}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExporting(null);
    }
  }

  return (
    <Card
      title={isOrg ? 'Organization audit log' : 'Audit log'}
      actions={(
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Button
            variant="outlined"
            size="small"
            startIcon={<DownloadOutlinedIcon fontSize="small" />}
            disabled={exporting !== null}
            onClick={() => handleExport('csv')}
          >
            {exporting === 'csv' ? 'Exporting…' : 'Export CSV'}
          </Button>
          <Button
            variant="outlined"
            size="small"
            startIcon={<DownloadOutlinedIcon fontSize="small" />}
            disabled={exporting !== null}
            onClick={() => handleExport('json')}
          >
            {exporting === 'json' ? 'Exporting…' : 'Export JSON'}
          </Button>
        </Stack>
      )}
    >
      <Box sx={{ p: 1.5, mb: 2, borderRadius: 2, bgcolor: 'background.default', border: 1, borderColor: 'divider' }}>
        <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
          {isOrg && (
            <TextField
              select
              size="small"
              label="Scope"
              value={scope}
              onChange={e => setScope(e.target.value as AuditScope)}
              sx={{ minWidth: 140, bgcolor: 'background.paper', borderRadius: 1 }}
            >
              {AUDIT_SCOPES.map(s => <MenuItem key={s} value={s}>{SCOPE_LABELS[s]}</MenuItem>)}
            </TextField>
          )}
          <TextField
            select
            size="small"
            label="Category"
            value={action}
            onChange={e => setAction(e.target.value)}
            sx={{ minWidth: 165, bgcolor: 'background.paper', borderRadius: 1 }}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
          >
            <MenuItem value="">All actions</MenuItem>
            {AUDIT_ACTION_GROUPS.map(g => <MenuItem key={g.prefix} value={g.prefix}>{g.label}</MenuItem>)}
          </TextField>
          <TextField
            select
            size="small"
            label="Actor"
            value={actorId}
            onChange={e => setActorId(e.target.value)}
            sx={{ minWidth: 165, bgcolor: 'background.paper', borderRadius: 1 }}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
          >
            <MenuItem value="">Anyone</MenuItem>
            {actors.map(a => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
          </TextField>
          <TextField
            select
            size="small"
            label="Target"
            value={targetType}
            onChange={e => setTargetType(e.target.value)}
            sx={{ minWidth: 150, bgcolor: 'background.paper', borderRadius: 1 }}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
          >
            <MenuItem value="">All targets</MenuItem>
            {AUDIT_TARGET_TYPES.map(t => <MenuItem key={t.value} value={t.value}>{t.label}</MenuItem>)}
          </TextField>
          <TextField
            type="date"
            size="small"
            label="From"
            value={fromDate}
            onChange={e => setFromDate(e.target.value)}
            sx={{ minWidth: 150, bgcolor: 'background.paper', borderRadius: 1 }}
            slotProps={{ inputLabel: { shrink: true } }}
          />
          <TextField
            type="date"
            size="small"
            label="To"
            value={toDate}
            onChange={e => setToDate(e.target.value)}
            sx={{ minWidth: 150, bgcolor: 'background.paper', borderRadius: 1 }}
            slotProps={{ inputLabel: { shrink: true } }}
          />
          <TextField
            type="search"
            size="small"
            label="Search"
            placeholder="Action, title, actor"
            value={search}
            onChange={e => setSearch(e.target.value)}
            sx={{ minWidth: { xs: '100%', sm: 200 }, bgcolor: 'background.paper', borderRadius: 1 }}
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
          {hasFilters && (
            <Button size="small" color="inherit" onClick={clearFilters}>Clear</Button>
          )}
        </Stack>
      </Box>

      {loading && items.length === 0 && <Loading />}
      <ErrorText>{error}</ErrorText>
      {!loading && !error && items.length === 0 && (
        <Muted>{hasFilters ? 'No audit events match these filters.' : 'No activity yet.'}</Muted>
      )}

      <List disablePadding>
        {items.map(e => (
          <ListItem key={e.id} divider disableGutters sx={{ justifyContent: 'space-between', gap: 2, alignItems: 'baseline', flexWrap: { xs: 'wrap', sm: 'nowrap' } }}>
            <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'baseline', flexWrap: 'wrap', minWidth: 0 }}>
              {isOrg && (
                <Chip
                  size="small"
                  variant="outlined"
                  color={e.scope === 'org' ? 'secondary' : e.scope === 'team' ? 'info' : 'default'}
                  label={e.project?.name || e.team?.name || 'Organization'}
                />
              )}
              <Typography variant="body2">
                <Typography component="span" variant="body2" sx={{ fontWeight: 500 }}>{e.actor?.name ?? 'Unknown user'}</Typography>{' '}
                <Typography component="span" variant="body2" color="text.secondary">{describeAudit(e)}</Typography>
              </Typography>
            </Stack>
            <Typography component="time" variant="body2" color="text.disabled" sx={{ whiteSpace: 'nowrap' }} dateTime={e.createdAt}>
              {new Date(e.createdAt).toLocaleString()}
            </Typography>
          </ListItem>
        ))}
      </List>

      {hasMore && (
        <Box sx={{ mt: 2, display: 'flex', justifyContent: 'center' }}>
          <Button
            variant="outlined"
            disabled={loadingMore || !nextBefore}
            onClick={handleLoadMore}
          >
            {loadingMore ? 'Loading…' : 'Load more'}
          </Button>
        </Box>
      )}
    </Card>
  );
}
