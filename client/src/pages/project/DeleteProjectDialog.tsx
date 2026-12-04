import { useNavigate } from 'react-router-dom';
import { DeleteWithSlugDialog, DeletionList } from '../../components/DeleteWithSlugDialog';
import type { Project, ProjectDeletionSummary } from '../../types/api';
import { plural } from '../../utils/plural';
import { api } from '../../utils/api';
import { useApi } from '../../utils/useApi';

export function DeleteProjectDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const summary = useApi<ProjectDeletionSummary>(`/projects/${project.id}/deletion`);
  const navigate = useNavigate();
  const s = summary.data;

  return (
    <DeleteWithSlugDialog
      kind="project"
      name={project.name}
      slug={project.slug}
      loading={summary.loading}
      loadError={summary.error}
      onClose={onClose}
      onDelete={async confirm => {
        await api(`/projects/${project.id}`, 'DELETE', { confirm });
        navigate(`/teams/${project.teamId}`, { replace: true });
      }}
      summary={s && (
        <DeletionList
          intro="Deleting this project also deletes:"
          items={[
            `${plural(s.entries, 'entry', 'entries')}, with their history, exports and published copies`,
            `${plural(s.contentTypes, 'content type')}, ${plural(s.globalFields, 'global field')} and ${plural(s.templates, 'document template')}`,
            plural(s.assets, 'asset'),
            `${plural(s.environments, 'environment')}, with their delivery tokens, and the project's webhooks and audit log`,
          ]}
          footnote={`The project's ${plural(s.members, 'member')} keep their accounts but lose access to it. What was saved from it to the team library stays there.`}
        />
      )}
    />
  );
}
