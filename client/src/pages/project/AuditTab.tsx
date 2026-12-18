import { AuditLogViewer } from '../../components/AuditLogViewer';

export function AuditTab({ projectId }: { projectId: string }) {
  return <AuditLogViewer mode="project" projectId={projectId} />;
}
