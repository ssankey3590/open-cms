import { PERMISSION_GROUPS } from '@opencms/shared';
import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { Card, Muted } from '../../components/ui';
import type { ProjectAccess, SchemaSummary } from '../../types/api';
import { useApi } from '../../utils/useApi';

export function OverviewTab({ projectId, access }: { projectId: string; access: ProjectAccess }) {
  const mine = new Set(access.permissions);
  const contentTypes = useApi<SchemaSummary[]>(access.contentTypes ? `/projects/${projectId}/content-types` : null);
  const title = (uid: string) => contentTypes.data?.find(ct => ct.uid === uid)?.title ?? uid;
  return (
    <Stack spacing={3}>
      <Card title="Content">
        <Muted>
          Write and publish content in the Entries tab. Content types, global fields, document templates and
          blueprints are under Content model.
        </Muted>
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
              <div key={g.label}>
                <Typography variant="subtitle2" component="h3" sx={{ mb: 0.5 }}>{g.label}</Typography>
                {granted.length === 0 ? (
                  <Muted>None</Muted>
                ) : (
                  <Typography component="ul" variant="body2" color="text.secondary" sx={{ m: 0, pl: 2.5 }}>
                    {granted.map(p => <li key={p.key}>{p.label}</li>)}
                  </Typography>
                )}
              </div>
            );
          })}
        </Box>
      </Card>
    </Stack>
  );
}
