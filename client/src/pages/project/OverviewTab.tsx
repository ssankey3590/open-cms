import type { ReactNode } from 'react';
import { PERMISSION_GROUPS, type Permission } from '@opencms/shared';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import ArticleOutlinedIcon from '@mui/icons-material/ArticleOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutlined';
import CloudUploadOutlinedIcon from '@mui/icons-material/CloudUploadOutlined';
import PermMediaOutlinedIcon from '@mui/icons-material/PermMediaOutlined';
import SchemaOutlinedIcon from '@mui/icons-material/SchemaOutlined';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { Card, Muted } from '../../components/ui';
import type { ProjectAccess, SchemaSummary } from '../../types/api';
import { useApi } from '../../utils/useApi';

type QuickTab = 'entries' | 'assets' | 'model' | 'delivery';

export function OverviewTab({ projectId, access, onNavigateTab }: {
  projectId: string;
  access: ProjectAccess;
  onNavigateTab?: (tab: QuickTab) => void;
}) {
  const mine = new Set(access.permissions);
  const can = (p: Permission) => mine.has(p);
  const contentTypes = useApi<SchemaSummary[]>(access.contentTypes ? `/projects/${projectId}/content-types` : null);
  const title = (uid: string) => contentTypes.data?.find(ct => ct.uid === uid)?.title ?? uid;

  const destinations: { tab: QuickTab; title: string; description: string; icon: ReactNode }[] = [
    ...(can('entries.read') ? [{
      tab: 'entries' as const,
      title: 'Entries',
      description: 'Write, review, export, and publish entries.',
      icon: <ArticleOutlinedIcon fontSize="small" />,
    }] : []),
    ...(can('entries.read') || can('assets.upload') ? [{
      tab: 'assets' as const,
      title: 'Assets',
      description: 'Upload and organize images and documents.',
      icon: <PermMediaOutlinedIcon fontSize="small" />,
    }] : []),
    ...(can('entries.read') || can('content_types.manage') || can('global_fields.manage') ? [{
      tab: 'model' as const,
      title: 'Content model',
      description: 'Content types, global fields, templates, and blueprints.',
      icon: <SchemaOutlinedIcon fontSize="small" />,
    }] : []),
    ...(can('environments.manage') || can('tokens.manage') || can('webhooks.manage') ? [{
      tab: 'delivery' as const,
      title: 'Delivery',
      description: 'Environments, API tokens, webhooks, and types.',
      icon: <CloudUploadOutlinedIcon fontSize="small" />,
    }] : []),
  ];

  return (
    <Stack spacing={3}>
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
                  <ArrowForwardIcon
                    className="quick-arrow"
                    aria-hidden="true"
                    sx={{ fontSize: 16, color: 'text.secondary', opacity: 0.45, transition: 'opacity 150ms ease, transform 150ms ease' }}
                  />
                </Stack>
                <Typography variant="subtitle2">{d.title}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ mt: 0.25 }}>{d.description}</Typography>
              </ButtonBase>
            ))}
          </Box>
        )}
      </Card>
      <Card title="What you can do here">
        {access.isTeamAdmin && !access.role && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            You oversee this project as a team admin: you can manage members and appoint owners, but you need a
            project role to work with content.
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
