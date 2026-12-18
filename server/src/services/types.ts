// TypeScript types for a project's delivery clients (see @opencms/shared typegen.ts).
import { generateTypes, type FieldDef } from '@opencms/shared';
import { forProject } from '../db/projectScope';
import type { ProjectDoc } from '../db/schema';
import { projectLocales } from './locales';

export async function projectTypes(project: ProjectDoc): Promise<string> {
  const repos = forProject(project._id);
  const [contentTypes, globalFields, taxonomies] = await Promise.all([
    repos.contentTypes.find().toArray(),
    repos.globalFields.find().toArray(),
    repos.taxonomies.find().sort({ uid: 1 }).toArray(),
  ]);
  const pick = ({ uid, title, description, schema, singleton }: { uid: string; title: string; description: string; schema: FieldDef[]; singleton?: boolean }) =>
    ({ uid, title, description, schema, ...(singleton && { singleton: true }) });
  return generateTypes({
    project: project.name,
    locales: projectLocales(project).locales.map(l => l.code),
    contentTypes: contentTypes.map(pick),
    globalFields: globalFields.map(pick),
    taxonomies: taxonomies.map(({ uid, name, description, terms }) => ({ uid, name, description, terms })),
  });
}
