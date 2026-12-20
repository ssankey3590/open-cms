import { describe, expect, it } from 'vitest';
import { topBarLinks } from './topBar';

const labels = (links: { label: string }[]) => links.map(l => l.label);

describe('topBarLinks', () => {
  it('shows an org admin’s pages in the bar on wider screens', () => {
    const { bar, menu } = topBarLinks('org_admin', false);
    expect(labels(bar)).toEqual(['Users', 'SSO', 'Data retention', 'Audit log']);
    expect(labels(menu)).toEqual(['Settings', 'Access tokens']);
  });

  it('moves an org admin’s pages into the account menu on phones', () => {
    const { bar, menu } = topBarLinks('org_admin', true);
    expect(bar).toEqual([]);
    expect(labels(menu)).toEqual(['Users', 'SSO', 'Data retention', 'Audit log', 'Settings', 'Access tokens']);
    expect(menu.map(l => l.to)).toEqual(['/admin/users', '/admin/sso', '/admin/retention', '/admin/audit', '/account/settings', '/account/tokens']);
  });

  it('gives members only their account pages, on any screen', () => {
    for (const narrow of [false, true]) {
      const { bar, menu } = topBarLinks('member', narrow);
      expect(bar).toEqual([]);
      expect(labels(menu)).toEqual(['Settings', 'Access tokens']);
    }
  });
});
