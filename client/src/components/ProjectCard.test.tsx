import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { Project } from '../types/api';
import { ProjectCard } from './ProjectCard';

const project: Project = {
  id: 'proj-1',
  teamId: 'team-1',
  name: 'Demo Project',
  slug: 'demo-project',
  description: 'A sample project',
  myRole: 'owner',
  myRoleName: 'Owner',
  locales: [{ code: 'en', name: 'English' }],
  defaultLocale: 'en',
};

describe('ProjectCard', () => {
  it('links to the project with only the project name as link text', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <ProjectCard project={project} showDescription />
      </MemoryRouter>,
    );
    expect(html).toContain('href="/projects/proj-1"');
    expect(html).toMatch(/<a[^>]*href="\/projects\/proj-1"[^>]*>Demo Project<\/a>/);
    expect(html).toContain('A sample project');
    expect(html).toContain('Owner');
  });

  it('omits description when showDescription is false and shows inherited access label without a role', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <ProjectCard project={{ ...project, myRole: null, myRoleName: null }} />
      </MemoryRouter>,
    );
    expect(html).not.toContain('A sample project');
    expect(html).toContain('Team access');

    const orgAdminHtml = renderToStaticMarkup(
      <MemoryRouter>
        <ProjectCard project={{ ...project, myRole: null, myRoleName: null }} inheritedRoleLabel="Org admin" />
      </MemoryRouter>,
    );
    expect(orgAdminHtml).toContain('Org admin');
  });
});
