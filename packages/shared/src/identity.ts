import type { OrgRole, TeamRole } from './org';

export const SSO_PRESETS = ['entra', 'okta', 'google', 'oidc'] as const;
export type SsoPreset = (typeof SSO_PRESETS)[number];

export const SSO_PRESET_LABELS: Record<SsoPreset, string> = {
  entra: 'Microsoft Entra ID',
  okta: 'Okta',
  google: 'Google',
  oidc: 'OpenID Connect',
};

export const SSO_DEFAULT_SCOPES = 'openid email profile';

export const SSO_LIMITS = {
  maxProviders: 10,
  maxName: 80,
  maxSlug: 50,
  maxGroupMappings: 100,
} as const;

export interface SsoGroupMapping {
  group: string;
  teamId: string;
  teamRole: TeamRole;
}

export interface SsoProviderInput {
  name: string;
  slug: string;
  preset: SsoPreset;
  issuer: string;
  clientId: string;
  clientSecret?: string;
  scopes?: string;
  enabled?: boolean;
  autoProvision?: boolean;
  defaultOrgRole?: OrgRole;
  groupClaim?: string;
  groupTeamMap?: SsoGroupMapping[];
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
  userinfoEndpoint?: string;
}

// Lowercase letters, digits and hyphens; cannot start or end with a hyphen.
export function isValidSsoSlug(slug: string): boolean {
  if (slug.length < 1 || slug.length > SSO_LIMITS.maxSlug) return false;
  if (slug.startsWith('-') || slug.endsWith('-')) return false;
  for (let i = 0; i < slug.length; i++) {
    const c = slug.charCodeAt(i);
    const ok = (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 45;
    if (!ok) return false;
  }
  return true;
}

// Validates an OIDC issuer or endpoint URL (https:// required unless allowHttp is true).
export function ssoIssuerProblem(raw: string, allowHttp = false): string | null {
  const trimmed = raw.trim();
  const isHttps = trimmed.startsWith('https://');
  const isHttp = trimmed.startsWith('http://');
  if (!isHttps && !isHttp) return 'Enter a valid URL starting with https://';
  if (isHttp && !allowHttp) return 'Issuer URL must use https://';
  const rest = trimmed.slice(isHttps ? 8 : 7);
  if (!rest || rest.startsWith('/')) return 'Enter a valid URL starting with https://';
  if (rest.includes('?') || rest.includes('#')) return 'Issuer URL must not include a query string or fragment';
  for (let i = 0; i < rest.length; i++) {
    if (rest.charCodeAt(i) <= 32) return 'Enter a valid URL starting with https://';
  }
  const slashIdx = rest.indexOf('/');
  const authority = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
  if (!authority) return 'Enter a valid URL starting with https://';
  if (authority.includes('@')) return 'Do not include credentials in the URL';
  return null;
}

export function normalizeIssuer(raw: string): string {
  let end = raw.length;
  while (end > 0 && raw[end - 1] === '/') end--;
  return raw.slice(0, end);
}

// Standard otpauth:// URI for authenticator apps (RFC 6238, SHA-1, 6 digits, 30 s).
export function buildOtpauthUri({ issuer, accountName, secret }: { issuer: string; accountName: string; secret: string }): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`;
  const query = [
    `secret=${encodeURIComponent(secret)}`,
    `issuer=${encodeURIComponent(issuer)}`,
    'algorithm=SHA1',
    'digits=6',
    'period=30',
  ].join('&');
  return `otpauth://totp/${label}?${query}`;
}

export function normalizeMfaCode(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch !== ' ' && ch !== '-' && ch !== '\t' && ch !== '\r' && ch !== '\n') out += ch.toUpperCase();
  }
  return out;
}

export function isTotpCodeFormat(raw: string): boolean {
  const code = normalizeMfaCode(raw);
  return /^\d{6}$/.test(code);
}

export function isRecoveryCodeFormat(raw: string): boolean {
  const code = normalizeMfaCode(raw);
  return /^[0-9A-F]{10}$/.test(code);
}
