import { useNavigate } from 'react-router-dom';
import { DeleteWithSlugDialog, DeletionList } from '../components/DeleteWithSlugDialog';
import type { Team, TeamDeletionSummary } from '../types/api';
import { plural } from '../utils/plural';
import { api } from '../utils/api';
import { useApi } from '../utils/useApi';

export function DeleteTeamDialog({ team, onClose }: { team: Team; onClose: () => void }) {
  const summary = useApi<TeamDeletionSummary>(`/teams/${team.id}/deletion`);
  const navigate = useNavigate();
  const s = summary.data;

  return (
    <DeleteWithSlugDialog
      kind="team"
      name={team.name}
      slug={team.slug}
      loading={summary.loading}
      loadError={summary.error}
      onClose={onClose}
      onDelete={async confirm => {
        await api(`/teams/${team.id}`, 'DELETE', { confirm });
        navigate('/', { replace: true });
      }}
      summary={s && (
        <DeletionList
          intro="Deleting this team also deletes:"
          items={[
            <>{plural(s.projects.length, 'project')}{s.projects.length > 0 && `: ${s.projects.map(p => p.name).join(', ')}`}</>,
            `${plural(s.entries, 'entry', 'entries')}, with their history, exports and published copies`,
            `${plural(s.contentTypes, 'content type')}, ${plural(s.globalFields, 'global field')} and ${plural(s.templates, 'document template')}`,
            plural(s.assets, 'asset'),
            `The team's ${plural(s.sections, 'section')} and ${plural(s.libraryItems, 'library item')}`,
            'Its delivery tokens, webhooks and audit log',
          ]}
          footnote={`The team's ${plural(s.members, 'member')} keep their accounts but lose access to it.`}
        />
      )}
    />
  );
}
