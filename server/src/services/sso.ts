// Enterprise SSO / OpenID Connect (Microsoft Entra ID, Okta, Google, generic OIDC).
// Outbound HTTP requests (discovery, token exchange, JWKS, userinfo) use safeLookup from
// webhooks.ts so private/internal addresses cannot be reached unless explicitly allowed.
import { createHash, createPublicKey, randomBytes, verify as cryptoVerify, type JsonWebKeyInput } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import bcrypt from 'bcryptjs';
import { ObjectId } from 'mongodb';
import { normalizeIssuer, ssoIssuerProblem, type OrgRole, type TeamRole } from '@opencms/shared';
import { collections } from '../db/mongo';
import type { SsoProviderDoc, UserDoc } from '../db/schema';
import { badRequest, forbidden, HttpError, notFound } from '../http/errors';
import { recordAudit, target } from './audit';
import { decryptSecret } from './secretBox';
import { createSession } from './sessions';
import { safeLookup, webhookUrlProblem } from './webhooks';

const STATE_TTL_MS = 10 * 60 * 1000;
const HTTP_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 512 * 1024;

export interface OidcDiscovery {
  issuer?: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
  jwks_uri?: string;
}

export interface OidcTokenResponse {
  access_token?: string;
  id_token?: string;
  token_type?: string;
}

export interface OidcUserClaims {
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  groups?: string[];
  [key: string]: unknown;
}

export interface SsoHttpClient {
  getJson<T>(url: string, headers?: Record<string, string>): Promise<T>;
  postForm<T>(url: string, params: Record<string, string>): Promise<T>;
}

const allowHttp = () => process.env.WEBHOOK_ALLOW_PRIVATE_URLS === 'true';

function httpRequestJson<T>(rawUrl: string, options: { method: 'GET' | 'POST'; headers?: Record<string, string>; body?: string }): Promise<T> {
  const problem = webhookUrlProblem(rawUrl);
  if (problem) return Promise.reject(new HttpError(502, `SSO endpoint rejected: ${problem}`));
  const url = new URL(rawUrl);
  const client = url.protocol === 'https:' ? https : http;
  return new Promise<T>((resolve, reject) => {
    const headers: Record<string, string | number> = {
      Accept: 'application/json',
      'User-Agent': 'OpenCMS-SSO',
      ...options.headers,
    };
    if (options.body !== undefined) {
      headers['Content-Length'] = Buffer.byteLength(options.body);
    }
    const req = client.request(url, { method: options.method, headers, lookup: safeLookup, timeout: HTTP_TIMEOUT_MS }, res => {
      const chunks: Buffer[] = [];
      let total = 0;
      res.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > MAX_RESPONSE_BYTES) {
          req.destroy(new Error('SSO response too large'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new HttpError(502, `SSO provider returned HTTP ${res.statusCode ?? 0}`));
        }
        try {
          resolve(JSON.parse(text) as T);
        } catch {
          reject(new HttpError(502, 'SSO provider returned invalid JSON'));
        }
      });
      res.on('error', err => reject(new HttpError(502, `SSO request failed: ${err.message}`)));
    });
    req.on('timeout', () => req.destroy(new Error('SSO request timed out')));
    req.on('error', err => reject(new HttpError(502, `SSO request failed: ${err.message}`)));
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

const defaultHttpClient: SsoHttpClient = {
  getJson<T>(url: string, headers?: Record<string, string>) {
    return httpRequestJson<T>(url, { method: 'GET', headers });
  },
  postForm<T>(url: string, params: Record<string, string>) {
    const body = new URLSearchParams(params).toString();
    return httpRequestJson<T>(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
  },
};

let activeHttpClient: SsoHttpClient = defaultHttpClient;

// Allows unit and BDD tests to inject a deterministic OIDC provider stub.
export function setSsoHttpClient(client: SsoHttpClient | null): void {
  activeHttpClient = client ?? defaultHttpClient;
}

export function generateCodeVerifier(): string {
  return randomBytes(32).toString('base64url');
}

export function codeChallengeS256(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

async function resolveDiscovery(provider: SsoProviderDoc): Promise<OidcDiscovery> {
  if (provider.authorizationEndpoint && provider.tokenEndpoint) {
    return {
      issuer: provider.issuer,
      authorization_endpoint: provider.authorizationEndpoint,
      token_endpoint: provider.tokenEndpoint,
      userinfo_endpoint: provider.userinfoEndpoint,
    };
  }
  const discoveryUrl = `${normalizeIssuer(provider.issuer)}/.well-known/openid-configuration`;
  const doc = await activeHttpClient.getJson<OidcDiscovery>(discoveryUrl);
  if (!doc.authorization_endpoint || !doc.token_endpoint) {
    throw new HttpError(502, 'OIDC discovery document is missing required endpoints');
  }
  return {
    ...doc,
    authorization_endpoint: provider.authorizationEndpoint || doc.authorization_endpoint,
    token_endpoint: provider.tokenEndpoint || doc.token_endpoint,
    userinfo_endpoint: provider.userinfoEndpoint || doc.userinfo_endpoint,
  };
}

interface JwtHeader { alg?: string; kid?: string }
interface JwtPayload extends OidcUserClaims { iss?: string; aud?: string | string[]; exp?: number; nonce?: string }

function decodeJwtParts(idToken: string): { header: JwtHeader; payload: JwtPayload; signingInput: string; signature: Buffer } {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new HttpError(401, 'Invalid ID token format');
  const header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString('utf8')) as JwtHeader;
  const payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as JwtPayload;
  return {
    header,
    payload,
    signingInput: `${parts[0]}.${parts[1]}`,
    signature: Buffer.from(parts[2]!, 'base64url'),
  };
}

async function verifyIdTokenSignature(
  header: JwtHeader,
  signingInput: string,
  signature: Buffer,
  jwksUri: string,
): Promise<void> {
  const jwks = await activeHttpClient.getJson<{ keys?: (Record<string, unknown> & { kid?: string })[] }>(jwksUri);
  const keys = Array.isArray(jwks.keys) ? jwks.keys : [];
  const jwk = (header.kid ? keys.find(k => k.kid === header.kid) : keys[0]) ?? keys[0];
  if (!jwk) throw new HttpError(401, 'Matching signing key not found in JWKS');

  const algMap: Record<string, string> = {
    RS256: 'RSA-SHA256',
    RS384: 'RSA-SHA384',
    RS512: 'RSA-SHA512',
    ES256: 'SHA256',
    ES384: 'SHA384',
    ES512: 'SHA512',
  };
  const nodeAlg = header.alg ? algMap[header.alg] : undefined;
  if (!nodeAlg) throw new HttpError(401, `Unsupported ID token algorithm: ${header.alg ?? 'none'}`);

  const keyObj = createPublicKey({ key: jwk as JsonWebKeyInput['key'], format: 'jwk' });
  const ok = header.alg?.startsWith('ES')
    ? cryptoVerify(nodeAlg, Buffer.from(signingInput), { key: keyObj, dsaEncoding: 'ieee-p1363' }, signature)
    : cryptoVerify(nodeAlg, Buffer.from(signingInput), keyObj, signature);
  if (!ok) throw new HttpError(401, 'ID token signature verification failed');
}

export async function startSsoLogin(slug: string, callbackUrl: string, returnTo?: string): Promise<string> {
  const provider = await collections().ssoProviders.findOne({ slug: { $eq: slug }, enabled: true });
  if (!provider) throw notFound('SSO provider not found');

  const discovery = await resolveDiscovery(provider);
  const state = randomBytes(24).toString('base64url');
  const nonce = randomBytes(24).toString('base64url');
  const codeVerifier = generateCodeVerifier();
  const expiresAt = new Date(Date.now() + STATE_TTL_MS);

  await collections().ssoStates.insertOne({
    _id: new ObjectId(),
    state,
    providerId: provider._id,
    nonce,
    codeVerifier,
    returnTo: returnTo && returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : undefined,
    expiresAt,
  });

  const authorizeUrl = new URL(discovery.authorization_endpoint);
  authorizeUrl.searchParams.set('response_type', 'code');
  authorizeUrl.searchParams.set('client_id', provider.clientId);
  authorizeUrl.searchParams.set('redirect_uri', callbackUrl);
  authorizeUrl.searchParams.set('scope', provider.scopes || 'openid email profile');
  authorizeUrl.searchParams.set('state', state);
  authorizeUrl.searchParams.set('nonce', nonce);
  authorizeUrl.searchParams.set('code_challenge', codeChallengeS256(codeVerifier));
  authorizeUrl.searchParams.set('code_challenge_method', 'S256');
  return authorizeUrl.toString();
}

const TEAM_ROLE_RANK: Record<TeamRole, number> = { member: 1, team_admin: 2, team_owner: 3 };

async function syncGroupTeamMemberships(userId: ObjectId, provider: SsoProviderDoc, claims: OidcUserClaims): Promise<void> {
  if (!provider.groupClaim || !provider.groupTeamMap.length) return;
  const rawGroups = claims[provider.groupClaim];
  if (!Array.isArray(rawGroups)) return;
  const userGroups = new Set(rawGroups.filter((g): g is string => typeof g === 'string'));
  if (userGroups.size === 0) return;

  // Compute highest mapped role per team for groups the user belongs to.
  const desired = new Map<string, { teamId: ObjectId; teamRole: TeamRole }>();
  for (const mapping of provider.groupTeamMap) {
    if (!userGroups.has(mapping.group)) continue;
    const key = mapping.teamId.toHexString();
    const prev = desired.get(key);
    if (!prev || TEAM_ROLE_RANK[mapping.teamRole] > TEAM_ROLE_RANK[prev.teamRole]) {
      desired.set(key, { teamId: mapping.teamId, teamRole: mapping.teamRole });
    }
  }

  const { teams, teamMembers } = collections();
  const now = new Date();
  for (const { teamId, teamRole } of desired.values()) {
    if (!(await teams.countDocuments({ _id: teamId }, { limit: 1 }))) continue;
    const existing = await teamMembers.findOne({ teamId, userId });
    if (!existing) {
      await teamMembers.insertOne({ _id: new ObjectId(), teamId, userId, teamRole, createdAt: now });
    } else if (TEAM_ROLE_RANK[teamRole] > TEAM_ROLE_RANK[existing.teamRole]) {
      await teamMembers.updateOne({ _id: existing._id }, { $set: { teamRole } });
    }
  }
}

export async function completeSsoLogin(
  slug: string,
  params: { code?: string; state?: string; error?: string },
  callbackUrl: string,
  meta: { userAgent?: string; ip?: string },
): Promise<{ user: UserDoc; sessionId: ObjectId; returnTo: string }> {
  if (params.error) throw new HttpError(401, `SSO sign-in was cancelled or denied (${params.error})`);
  if (!params.code || !params.state) throw badRequest('Missing authorization code or state');

  const provider = await collections().ssoProviders.findOne({ slug: { $eq: slug }, enabled: true });
  if (!provider) throw notFound('SSO provider not found');

  // Consume the state atomically so it cannot be replayed.
  const stateDoc = await collections().ssoStates.findOneAndDelete({
    state: { $eq: params.state },
    providerId: provider._id,
    expiresAt: { $gt: new Date() },
  });
  if (!stateDoc) throw new HttpError(401, 'SSO sign-in session expired or invalid. Please try again.');

  const discovery = await resolveDiscovery(provider);
  const tokenParams: Record<string, string> = {
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: callbackUrl,
    client_id: provider.clientId,
    code_verifier: stateDoc.codeVerifier,
  };
  if (provider.clientSecretEncrypted) {
    tokenParams.client_secret = decryptSecret(provider.clientSecretEncrypted);
  }

  const tokens = await activeHttpClient.postForm<OidcTokenResponse>(discovery.token_endpoint, tokenParams);
  let claims: OidcUserClaims | null = null;

  if (tokens.id_token) {
    const { header, payload, signingInput, signature } = decodeJwtParts(tokens.id_token);
    if (discovery.jwks_uri) {
      await verifyIdTokenSignature(header, signingInput, signature, discovery.jwks_uri);
    }
    if (payload.iss && normalizeIssuer(payload.iss) !== normalizeIssuer(provider.issuer)) {
      throw new HttpError(401, 'ID token issuer mismatch');
    }
    const audList = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
    if (!audList.includes(provider.clientId)) {
      throw new HttpError(401, 'ID token audience mismatch');
    }
    if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) {
      throw new HttpError(401, 'ID token has expired');
    }
    if (payload.nonce !== stateDoc.nonce) {
      throw new HttpError(401, 'ID token nonce mismatch');
    }
    claims = payload;
  }

  if (discovery.userinfo_endpoint && tokens.access_token && (!claims?.email || (provider.groupClaim && !claims[provider.groupClaim]))) {
    const info = await activeHttpClient.getJson<OidcUserClaims>(discovery.userinfo_endpoint, {
      Authorization: `Bearer ${tokens.access_token}`,
    });
    claims = claims ? { ...info, ...claims, email: claims.email ?? info.email, name: claims.name ?? info.name } : info;
    if (provider.groupClaim && !claims[provider.groupClaim] && info[provider.groupClaim]) {
      claims[provider.groupClaim] = info[provider.groupClaim];
    }
  }

  if (!claims?.sub || !claims.email) {
    throw new HttpError(401, 'SSO provider did not return a subject and email address');
  }

  const email = claims.email.trim().toLowerCase();
  const displayName = (typeof claims.name === 'string' && claims.name.trim()) ? claims.name.trim() : email.split('@')[0]!;
  const { users } = collections();
  const now = new Date();

  let user = await users.findOne({ 'ssoIdentities.providerId': provider._id, 'ssoIdentities.subject': claims.sub });
  if (!user) {
    user = await users.findOne({ email });
  }

  if (!user) {
    if (!provider.autoProvision) {
      throw forbidden('No OpenCMS account matches this SSO identity. Contact an administrator.');
    }
    const newUser: UserDoc = {
      _id: new ObjectId(),
      email,
      name: displayName,
      passwordHash: await bcrypt.hash(randomBytes(32).toString('hex'), 12),
      orgRole: provider.defaultOrgRole as OrgRole,
      isActive: true,
      ssoIdentities: [{ providerId: provider._id, subject: claims.sub, linkedAt: now }],
      createdAt: now,
      updatedAt: now,
    };
    await users.insertOne(newUser);
    user = newUser;
  } else {
    if (!user.isActive) {
      throw forbidden('This account has been deactivated. Contact an administrator.');
    }
    const alreadyLinked = user.ssoIdentities?.some(i => i.providerId.equals(provider._id) && i.subject === claims!.sub);
    if (!alreadyLinked) {
      await users.updateOne(
        { _id: user._id },
        {
          $push: { ssoIdentities: { providerId: provider._id, subject: claims.sub, linkedAt: now } },
          $set: { updatedAt: now },
        },
      );
    }
  }

  await syncGroupTeamMemberships(user._id, provider, claims);

  const session = await createSession(user._id, { userAgent: meta.userAgent, ip: meta.ip });
  await recordAudit({
    actorId: user._id,
    action: 'user.sso_login',
    target: target('sso_provider', provider._id),
    details: { provider: provider.slug, preset: provider.preset },
  });

  return { user, sessionId: session._id, returnTo: stateDoc.returnTo || '/' };
}

export function validateProviderUrls(input: {
  issuer: string;
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
  userinfoEndpoint?: string;
}): string | null {
  const httpOk = allowHttp();
  const issuerErr = ssoIssuerProblem(input.issuer, httpOk);
  if (issuerErr) return issuerErr;
  for (const [label, val] of [
    ['Authorization endpoint', input.authorizationEndpoint],
    ['Token endpoint', input.tokenEndpoint],
    ['Userinfo endpoint', input.userinfoEndpoint],
  ] as const) {
    if (!val) continue;
    const err = ssoIssuerProblem(val, httpOk);
    if (err) return `${label}: ${err}`;
  }
  return null;
}

export function ssoProviderDto(p: SsoProviderDoc) {
  return {
    id: p._id.toHexString(),
    name: p.name,
    slug: p.slug,
    preset: p.preset,
    issuer: p.issuer,
    clientId: p.clientId,
    hasClientSecret: Boolean(p.clientSecretEncrypted),
    scopes: p.scopes,
    enabled: p.enabled,
    autoProvision: p.autoProvision,
    defaultOrgRole: p.defaultOrgRole,
    groupClaim: p.groupClaim ?? '',
    groupTeamMap: p.groupTeamMap.map(m => ({ group: m.group, teamId: m.teamId.toHexString(), teamRole: m.teamRole })),
    authorizationEndpoint: p.authorizationEndpoint ?? '',
    tokenEndpoint: p.tokenEndpoint ?? '',
    userinfoEndpoint: p.userinfoEndpoint ?? '',
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

export function publicSsoProviderDto(p: SsoProviderDoc) {
  return {
    id: p._id.toHexString(),
    name: p.name,
    slug: p.slug,
    preset: p.preset,
  };
}
