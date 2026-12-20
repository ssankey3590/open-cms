import { describe, expect, it } from 'vitest';
import { helpLinkFrom, openedFrom, returnLink, type TabMemory } from './returnLink';

const DASHBOARD = { label: 'Return to Dashboard', to: '/' };
const SIGN_IN = { label: 'Return to login', to: '/login' };

// A tab's sessionStorage.
function tabMemory(): TabMemory {
  const items = new Map<string, string>();
  return { getItem: key => items.get(key) ?? null, setItem: (key, value) => { items.set(key, value); } };
}

describe('the way back from help', () => {
  it('puts the page help is opened from in the help address, and reads it back', () => {
    const address = helpLinkFrom('/projects/p1?tab=entries&view=trash');
    expect(address).toBe('/help?from=%2Fprojects%2Fp1%3Ftab%3Dentries%26view%3Dtrash');
    expect(openedFrom(new URL(address, 'https://opencms.test').search)).toBe('/projects/p1?tab=entries&view=trash');
    expect(openedFrom('')).toBeNull();
  });

  it('remembers that page in the tab, for help addresses without it (a reload, a typed address)', () => {
    const tab = tabMemory();
    expect(openedFrom('?from=%2Fprojects%2Fp1%2Fentries%2Fe1', tab)).toBe('/projects/p1/entries/e1');
    expect(openedFrom('', tab)).toBe('/projects/p1/entries/e1');
    expect(openedFrom('?from=%2Faccount%2Fsettings', tab)).toBe('/account/settings');
    expect(openedFrom('', tab)).toBe('/account/settings');
    expect(openedFrom('', tabMemory())).toBeNull();
  });

  it.each([
    ['/', 'Dashboard'],
    ['/teams/t1', 'Team'],
    ['/teams/t1/sections/quote', 'Section'],
    ['/projects/p1', 'Project'],
    ['/projects/p1/content-types/article', 'Content type'],
    ['/projects/p1/global-fields/seo', 'Global field'],
    ['/projects/p1/reusable-blocks/quote', 'Reusable block'],
    ['/projects/p1/block-groups/hero', 'Block group'],
    ['/projects/p1/entries/e1', 'Entry'],
    ['/projects/p1/templates/t1', 'Template'],
    ['/account/settings', 'Settings'],
    ['/account/tokens', 'Access tokens'],
    ['/admin/users', 'Users'],
    ['/admin/sso', 'SSO'],
    ['/admin/retention', 'Data retention'],
  ])('leads back to %s as "Return to %s"', (page, name) => {
    expect(returnLink(page, true)).toEqual({ label: `Return to ${name}`, to: page });
  });

  it('keeps the page\'s query and anchor, and drops a trailing slash', () => {
    expect(returnLink('/projects/p1?tab=assets#top', true)).toEqual({ label: 'Return to Project', to: '/projects/p1?tab=assets#top' });
    expect(returnLink('/projects/p1/', true)).toEqual({ label: 'Return to Project', to: '/projects/p1' });
  });

  it('leads to the dashboard from anything that isn\'t a page of the app', () => {
    const elsewhere = [
      null, '', 'projects/p1', 'https://example.com/', '//example.com/projects/p1', '/\\example.com',
      '/help', '/help/getting-started', '/login', '/projects', '/projects/p1/nowhere', '/projects//entries/e1',
    ];
    for (const from of elsewhere) expect(returnLink(from, true), String(from)).toEqual(DASHBOARD);
  });

  it('leads to the sign-in page when no one is signed in, wherever help was opened from', () => {
    expect(returnLink('/projects/p1/entries/e1', false)).toEqual(SIGN_IN);
    expect(returnLink(null, false)).toEqual(SIGN_IN);
  });
});
