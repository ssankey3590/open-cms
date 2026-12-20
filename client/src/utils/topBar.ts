import type { OrgRole } from '@opencms/shared';

export type TopBarLink = { label: string; to: string };

const ADMIN_LINKS: TopBarLink[] = [
  { label: 'Users', to: '/admin/users' },
  { label: 'SSO', to: '/admin/sso' },
  { label: 'Data retention', to: '/admin/retention' },
  { label: 'Audit log', to: '/admin/audit' },
];

const ACCOUNT_LINKS: TopBarLink[] = [
  { label: 'Settings', to: '/account/settings' },
  { label: 'Access tokens', to: '/account/tokens' },
];

// Where the top bar's page links go: an org admin's pages sit in the bar, except on a phone
// (`narrow`), where they move into the account menu so the bar fits the screen.
export function topBarLinks(orgRole: OrgRole | undefined, narrow: boolean): { bar: TopBarLink[]; menu: TopBarLink[] } {
  const admin = orgRole === 'org_admin' ? ADMIN_LINKS : [];
  return narrow ? { bar: [], menu: [...admin, ...ACCOUNT_LINKS] } : { bar: admin, menu: ACCOUNT_LINKS };
}
