import type { ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { PERMISSION_GROUPS, type Permission } from '@opencms/shared';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import ArticleOutlinedIcon from '@mui/icons-material/ArticleOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutlineOutlined';
import CloudUploadOutlinedIcon from '@mui/icons-material/CloudUploadOutlined';
import PermMediaOutlinedIcon from '@mui/icons-material/PermMediaOutlined';
import RateReviewOutlinedIcon from '@mui/icons-material/RateReviewOutlined';
import RocketLaunchOutlinedIcon from '@mui/icons-material/RocketLaunchOutlined';
import ScheduleOutlinedIcon from '@mui/icons-material/ScheduleOutlined';
import SchemaOutlinedIcon from '@mui/icons-material/SchemaOutlined';
import SyncProblemOutlinedIcon from '@mui/icons-material/SyncProblemOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import Chip from '@mui/material/Chip';
import Link from '@mui/material/Link';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { Card, ErrorText, Loading, Muted } from '../../components/ui';
import type { ProjectAccess, ProjectOverview, SchemaSummary } from '../../types/api';
import { describeAudit } from '../../utils/auditDescribe';
import { useApi } from '../../utils/useApi';
import { stageColor } from '../entries/stages';

type QuickTab = 'entries' | 'assets' | 'model' | 'delivery' | 'audit';

export function OverviewTab({ projectId, access, onNavigateTab }: {
  projectId: string;
  access: ProjectAccess;
  onNavigateTab?: (tab: QuickTab, params?: Record<string, string>) => void;
}) {
  const mine = new Set(access.permissions);
  const can = (p: Permission) => mine.has(p);
  const overview = useApi<ProjectOverview>(`/projects/${projectId}/overview`);
  const contentTypes = useApi<SchemaSummary[]>(access.contentTypes ? `/projects/${projectId}/content-types` : null);
  const title = (uid: string) => contentTypes.data?.find(ct => ct.uid === uid)?.title ?? uid;

  const data = overview.data;

  const destinations: { tab: QuickTab; title: string; count?: number; description: string; icon: ReactNode }[] = [
    ...(can('entries.read') ? [{
      tab: 'entries' as const,
      title: 'Entries',
      count: data?.entries?.total,
      description: 'Write, review, export, and publish entries.',
      icon: <ArticleOutlinedIcon fontSize="small" />,
    }] : []),
    ...(can('entries.read') || can('assets.upload') ? [{
      tab: 'assets' as const,
      title: 'Assets',
      count: data?.counts.assets,
      description: 'Upload and organize images and documents.',
      icon: <PermMediaOutlinedIcon fontSize="small" />,
    }] : []),
    ...(can('entries.read') || can('content_types.manage') || can('global_fields.manage') ? [{
      tab: 'model' as const,
      title: 'Content model',
      count: data?.counts.contentTypes,
      description: 'Content types, global fields, templates, and blueprints.',
      icon: <SchemaOutlinedIcon fontSize="small" />,
    }] : []),
    ...(can('environments.manage') || can('tokens.manage') || can('webhooks.manage') ? [{
      tab: 'delivery' as const,
      title: 'Delivery',
      count: data?.counts.environments,
      description: 'Environments, API tokens, webhooks, and types.',
      icon: <CloudUploadOutlinedIcon fontSize="small" />,
    }] : []),
  ];

  return (
    <Stack spacing={3}>
      {overview.loading && !data && <Loading />}
      <ErrorText>{overview.error}</ErrorText>

      {data?.entries && (
        <Box
          sx={{
            display: 'grid',
            gap: 2,
            gridTemplateColumns: { xs: '1fr', md: 'repeat(2, 1fr)' },
          }}
        >
          {/* Workflow stage breakdown */}
          <Card
            title="Workflow status"
            actions={onNavigateTab && (
              <Button size="small" endIcon={<ArrowForwardIcon fontSize="small" />} onClick={() => onNavigateTab('entries')}>
                All entries ({data.entries.total})
              </Button>
            )}
          >
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', mb: 1.5 }}>
              {data.entries.byStage.map(s => (
                <Chip
                  key={s.stage}
                  color={stageColor(s.stage)}
                  variant={s.count > 0 ? 'filled' : 'outlined'}
                  label={`${s.name}: ${s.count}`}
                  onClick={onNavigateTab ? () => onNavigateTab('entries', { stage: s.stage }) : undefined}
                />
              ))}
            </Stack>
            <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
              <Typography variant="body2" color="text.secondary">
                {data.entries.total} live {data.entries.total === 1 ? 'entry' : 'entries'}
                {data.entries.trashed > 0 ? ` · ${data.entries.trashed} in Trash` : ''}
              </Typography>
              {data.entries.trashed > 0 && onNavigateTab && (
                <Button size="small" color="inherit" onClick={() => onNavigateTab('entries', { view: 'trash' })}>
                  Open Trash
                </Button>
              )}
            </Stack>
          </Card>

          {/* Waiting for your review */}
          <Card
            title="Waiting for your review"
            actions={onNavigateTab && data.waitingForReview && data.waitingForReview.count > 0 && (
              <Button size="small" endIcon={<ArrowForwardIcon fontSize="small" />} onClick={() => onNavigateTab('entries', { stage: 'in_review' })}>
                View all ({data.waitingForReview.count})
              </Button>
            )}
          >
            {data.waitingForReview && data.waitingForReview.count === 0 ? (
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', color: 'text.secondary' }}>
                <RateReviewOutlinedIcon fontSize="small" aria-hidden="true" />
                <Typography variant="body2" color="text.secondary">Nothing waiting for your review right now.</Typography>
              </Stack>
            ) : (
              <List disablePadding dense>
                {data.waitingForReview?.items.map(item => (
                  <ListItem key={item.id} divider disableGutters sx={{ justifyContent: 'space-between', gap: 1.5 }}>
                    <Box sx={{ minWidth: 0 }}>
                      <Link component={RouterLink} to={`/projects/${projectId}/entries/${item.id}`} underline="hover" sx={{ fontWeight: 500 }}>
                        {item.title || 'Untitled'}
                      </Link>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                        {item.contentType.title}{item.updatedBy.name ? ` · updated by ${item.updatedBy.name}` : ''}
                      </Typography>
                    </Box>
                    <Chip size="small" color={stageColor(item.workflowStage)} label={item.stageName} />
                  </ListItem>
                ))}
              </List>
            )}
          </Card>

          {/* Stale published entries */}
          <Card
            title="Unpublished changes"
            actions={onNavigateTab && data.stalePublished && data.stalePublished.count > 0 && (
              <Button size="small" endIcon={<ArrowForwardIcon fontSize="small" />} onClick={() => onNavigateTab('entries', { publishStatus: 'stale' })}>
                View all ({data.stalePublished.count})
              </Button>
            )}
          >
            {data.stalePublished && data.stalePublished.count === 0 ? (
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', color: 'text.secondary' }}>
                <SyncProblemOutlinedIcon fontSize="small" aria-hidden="true" />
                <Typography variant="body2" color="text.secondary">All published entries are up to date.</Typography>
              </Stack>
            ) : (
              <List disablePadding dense>
                {data.stalePublished?.items.map(item => (
                  <ListItem key={item.id} divider disableGutters sx={{ justifyContent: 'space-between', gap: 1.5 }}>
                    <Box sx={{ minWidth: 0 }}>
                      <Link component={RouterLink} to={`/projects/${projectId}/entries/${item.id}`} underline="hover" sx={{ fontWeight: 500 }}>
                        {item.title || 'Untitled'}
                      </Link>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                        {item.contentType.title} · v{item.version}
                      </Typography>
                    </Box>
                    <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                      {item.staleEnvironments.map(env => (
                        <Chip key={env} size="small" color="warning" variant="outlined" label={env} />
                      ))}
                    </Stack>
                  </ListItem>
                ))}
              </List>
            )}
          </Card>

          {/* Upcoming scheduled actions & open releases */}
          <Card
            title="Scheduled & releases"
            actions={onNavigateTab && (
              <Stack direction="row" spacing={0.5}>
                <Button size="small" startIcon={<ScheduleOutlinedIcon fontSize="small" />} onClick={() => onNavigateTab('entries', { view: 'scheduled' })}>
                  Scheduled ({data.scheduled?.count ?? 0})
                </Button>
                <Button size="small" startIcon={<RocketLaunchOutlinedIcon fontSize="small" />} onClick={() => onNavigateTab('entries', { view: 'releases' })}>
                  Releases ({data.releases?.count ?? 0})
                </Button>
              </Stack>
            )}
          >
            {(data.scheduled?.count ?? 0) === 0 && (data.releases?.count ?? 0) === 0 ? (
              <Muted>No upcoming scheduled actions or open releases.</Muted>
            ) : (
              <List disablePadding dense>
                {data.scheduled?.items.map(s => (
                  <ListItem key={s.id} divider disableGutters sx={{ justifyContent: 'space-between', gap: 1.5 }}>
                    <Box sx={{ minWidth: 0 }}>
                      <Link component={RouterLink} to={`/projects/${projectId}/entries/${s.entryId}`} underline="hover" sx={{ fontWeight: 500 }}>
                        {s.title || 'Untitled'}
                      </Link>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                        Scheduled {s.action} to {s.environment}
                      </Typography>
                    </Box>
                    <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                      {new Date(s.at).toLocaleString()}
                    </Typography>
                  </ListItem>
                ))}
                {data.releases?.items.map(r => (
                  <ListItem key={r.id} divider disableGutters sx={{ justifyContent: 'space-between', gap: 1.5 }}>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body2" sx={{ fontWeight: 500 }}>{r.name}</Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                        Release · {r.environment} · {r.itemCount} {r.itemCount === 1 ? 'entry' : 'entries'}
                      </Typography>
                    </Box>
                    <Chip size="small" variant="outlined" color={r.status === 'scheduled' ? 'info' : 'default'} label={r.status} />
                  </ListItem>
                ))}
              </List>
            )}
          </Card>
        </Box>
      )}

      {data?.recentActivity && data.recentActivity.length > 0 && (
        <Card
          title="Recent activity"
          actions={onNavigateTab && (
            <Button size="small" endIcon={<ArrowForwardIcon fontSize="small" />} onClick={() => onNavigateTab('audit')}>
              View audit log
            </Button>
          )}
        >
          <List disablePadding dense>
            {data.recentActivity.map(e => (
              <ListItem key={e.id} divider disableGutters sx={{ justifyContent: 'space-between', gap: 2, alignItems: 'baseline' }}>
                <Typography variant="body2">
                  <Typography component="span" variant="body2" sx={{ fontWeight: 500 }}>{e.actor?.name ?? 'Unknown user'}</Typography>{' '}
                  <Typography component="span" variant="body2" color="text.secondary">{describeAudit(e)}</Typography>
                </Typography>
                <Typography component="time" variant="caption" color="text.disabled" sx={{ whiteSpace: 'nowrap' }} dateTime={e.createdAt}>
                  {new Date(e.createdAt).toLocaleString()}
                </Typography>
              </ListItem>
            ))}
          </List>
        </Card>
      )}

      <Card title="Content">
        <Muted>
          Write and publish content in the Entries tab. Content types, global fields, document templates and
          blueprints are under Content model.
        </Muted>
        {onNavigateTab && destinations.length > 0 && (
          <Box
            sx={{
              display: 'grid',
              gap: 1.5,
              mt: 2,
              gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: `repeat(${Math.min(destinations.length, 4)}, 1fr)` },
            }}
          >
            {destinations.map(d => (
              <ButtonBase
                key={d.tab}
                onClick={() => onNavigateTab(d.tab)}
                sx={{
                  textAlign: 'left',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  p: 2,
                  borderRadius: 2.5,
                  border: 1,
                  borderColor: 'divider',
                  bgcolor: 'background.default',
                  transition: 'border-color 150ms ease, background-color 150ms ease',
                  '&:hover': {
                    borderColor: 'primary.main',
                    bgcolor: 'action.hover',
                    '& .quick-arrow': { opacity: 1, transform: 'translateX(2px)' },
                  },
                }}
              >
                <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1.25 }}>
                  <Box
                    aria-hidden="true"
                    sx={{
                      width: 34,
                      height: 34,
                      borderRadius: 2,
                      bgcolor: 'action.selected',
                      color: 'primary.main',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {d.icon}
                  </Box>
                  <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                    {d.count !== undefined && <Chip size="small" label={d.count} />}
                    <ArrowForwardIcon
                      className="quick-arrow"
                      aria-hidden="true"
                      sx={{ fontSize: 16, color: 'text.secondary', opacity: 0.45, transition: 'opacity 150ms ease, transform 150ms ease' }}
                    />
                  </Stack>
                </Stack>
                <Typography variant="subtitle2">{d.title}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ mt: 0.25 }}>{d.description}</Typography>
              </ButtonBase>
            ))}
          </Box>
        )}
      </Card>

      <Card title="What you can do here">
        {(access.isOrgAdmin || access.isTeamOwner
          ? access.role !== 'owner'
          : access.isTeamAdmin && access.role !== 'owner' && access.role !== 'admin') && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {access.isOrgAdmin
              ? 'You have full owner access to this project as an org admin.'
              : access.isTeamOwner
                ? 'You have full owner access to this project as a team owner.'
                : 'You have full admin access to this project as a team admin.'}
          </Typography>
        )}
        {access.contentTypes && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Your role works with entries of these content types only: {access.contentTypes.map(title).join(', ') || 'none'}. Entries of
            other content types are read only for you.
          </Typography>
        )}
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(3, 1fr)' } }}>
          {PERMISSION_GROUPS.map(g => {
            const granted = g.permissions.filter(p => mine.has(p.key));
            return (
              <Paper
                key={g.label}
                variant="outlined"
                sx={{ p: 2, borderRadius: 2, bgcolor: 'background.default' }}
              >
                <Typography variant="subtitle2" component="h3" sx={{ mb: 1 }}>{g.label}</Typography>
                {granted.length === 0 ? (
                  <Muted>None</Muted>
                ) : (
                  <Stack component="ul" spacing={0.5} sx={{ m: 0, p: 0, listStyle: 'none' }}>
                    {granted.map(p => (
                      <Stack component="li" key={p.key} direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                        <CheckCircleOutlineIcon sx={{ fontSize: 15, color: 'success.main', flexShrink: 0 }} aria-hidden="true" />
                        <Typography variant="body2" color="text.secondary">{p.label}</Typography>
                      </Stack>
                    ))}
                  </Stack>
                )}
              </Paper>
            );
          })}
        </Box>
      </Card>
    </Stack>
  );
}
