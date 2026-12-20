// The help site's way back to the app, the button at its top right: "Return to Entry" and the
// like, leading back to the page help was opened from. Help opens in a tab of its own, so the
// (?) icon puts that page in the help address (?from=), and the tab remembers it while the
// reader moves between articles or reloads. Someone who isn't signed in goes to the sign-in page.

export interface ReturnLink { label: string; to: string }

// A tab's sessionStorage.
export interface TabMemory {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const RETURN_PARAM = 'from';
const REMEMBERED = 'opencms-help-from';

// The app's pages (App.tsx), by the names people know them by.
const PAGES: { path: string; name: string }[] = [
  { path: '/', name: 'Dashboard' },
  { path: '/teams/:teamId', name: 'Team' },
  { path: '/teams/:teamId/sections/:uid', name: 'Section' },
  { path: '/projects/:projectId', name: 'Project' },
  { path: '/projects/:projectId/content-types/:uid', name: 'Content type' },
  { path: '/projects/:projectId/global-fields/:uid', name: 'Global field' },
  { path: '/projects/:projectId/reusable-blocks/:uid', name: 'Reusable block' },
  { path: '/projects/:projectId/block-groups/:uid', name: 'Block group' },
  { path: '/projects/:projectId/taxonomies/:uid', name: 'Taxonomy' },
  { path: '/projects/:projectId/entries/:entryId', name: 'Entry' },
  { path: '/projects/:projectId/templates/:templateId', name: 'Template' },
  { path: '/account/settings', name: 'Settings' },
  { path: '/account/tokens', name: 'Access tokens' },
  { path: '/admin/users', name: 'Users' },
  { path: '/admin/sso', name: 'SSO' },
  { path: '/admin/retention', name: 'Data retention' },
  { path: '/admin/audit', name: 'Audit log' },
];

const DASHBOARD: ReturnLink = { label: 'Return to Dashboard', to: '/' };
const SIGN_IN: ReturnLink = { label: 'Return to login', to: '/login' };

/** The help site's address, opened from `page` (a path of the app, with its query). */
export function helpLinkFrom(page: string): string {
  return `/help?${RETURN_PARAM}=${encodeURIComponent(page)}`;
}

/** The page help was opened from: as the help address says, else as the tab remembers it. */
export function openedFrom(search: string, memory?: TabMemory): string | null {
  const from = new URLSearchParams(search).get(RETURN_PARAM);
  if (from !== null) memory?.setItem(REMEMBERED, from);
  return from ?? memory?.getItem(REMEMBERED) ?? null;
}

/** What the help site's button says, and where it leads. */
export function returnLink(from: string | null, signedIn: boolean): ReturnLink {
  if (!signedIn) return SIGN_IN;
  return (from && appPage(from)) || DASHBOARD;
}

// Only a page of the app is a way back: another website, the help itself or an address the
// app doesn't have isn't one.
function appPage(from: string): ReturnLink | null {
  const cut = from.search(/[?#]/);
  const rest = cut === -1 ? '' : from.slice(cut);
  const parts = (cut === -1 ? from : from.slice(0, cut)).split('/');
  if (parts.length > 2 && parts[parts.length - 1] === '') parts.pop(); // a trailing slash
  const page = PAGES.find(({ path }) => {
    const want = path.split('/');
    return want.length === parts.length && want.every((part, i) => (part.startsWith(':') ? parts[i] !== '' : part === parts[i]));
  });
  return page ? { label: `Return to ${page.name}`, to: parts.join('/') + rest } : null;
}
