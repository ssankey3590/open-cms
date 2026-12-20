import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { AppShell } from '../components/AppShell';
import { AuditLogViewer } from '../components/AuditLogViewer';

export function OrgAuditPage() {
  return (
    <AppShell breadcrumbs={[{ label: 'Teams', to: '/' }, { label: 'Audit log' }]}>
      <Box sx={{ mb: 2.5 }}>
        <Typography variant="h4" component="h1">Organization audit log</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          Security, user administration, data retention, team, and project activity across the organization.
        </Typography>
      </Box>
      <AuditLogViewer mode="org" />
    </AppShell>
  );
}
