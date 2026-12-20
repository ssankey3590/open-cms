// Enterprise identity BDD steps: TOTP MFA and OIDC SSO.
import { createSign, generateKeyPairSync } from 'node:crypto';
import { After, Then, When } from '@cucumber/cucumber';
import request from 'supertest';
import { collections } from '../../server/src/db/mongo';
import { totpCode } from '../../server/src/services/mfa';
import { setSsoHttpClient, type OidcDiscovery, type OidcTokenResponse } from '../../server/src/services/sso';
import { assert } from '../support/expect';
import { app, type OpenCMSWorld } from '../support/world';

After(() => {
  setSsoHttpClient(null);
});

When('{string} sets up and confirms two-factor authentication', async function (this: OpenCMSWorld, name: string) {
  const setup = await this.must(name, 'POST', '/api/account/mfa/setup');
  const secret = (setup.body as { secret: string }).secret;
  this.vars.set(`mfa-secret:${name}`, secret);
  const code = totpCode(secret);
  const confirmed = await this.must(name, 'POST', '/api/account/mfa/confirm', { code });
  this.vars.set(`mfa-recovery:${name}`, (confirmed.body as { recoveryCodes: string[] }).recoveryCodes);
});

Then('{string} receives {int} recovery codes', function (this: OpenCMSWorld, name: string, count: number) {
  const codes = this.vars.get(`mfa-recovery:${name}`) as string[] | undefined;
  assert.ok(Array.isArray(codes), 'Expected recovery codes');
  assert.equal(codes.length, count);
});

When('{string} completes two-factor verification with a valid authenticator code', async function (this: OpenCMSWorld, name: string) {
  const challengeToken = (this.lastResponse().body as { challengeToken: string }).challengeToken;
  const secret = this.vars.get(`mfa-secret:${name}`) as string;
  await this.send(null, 'POST', '/api/auth/mfa/verify', { challengeToken, code: totpCode(secret) });
});

When('{string} completes two-factor verification with recovery code {int}', async function (this: OpenCMSWorld, name: string, index: number) {
  const challengeToken = (this.lastResponse().body as { challengeToken: string }).challengeToken;
  const codes = this.vars.get(`mfa-recovery:${name}`) as string[];
  await this.send(null, 'POST', '/api/auth/mfa/verify', { challengeToken, code: codes[index - 1] });
});

When('{string} resets two-factor authentication for {string}', async function (this: OpenCMSWorld, adminName: string, targetName: string) {
  await this.send(adminName, 'DELETE', `/api/users/${this.user(targetName)._id.toHexString()}/mfa`);
});

When(
  '{string} configures an OIDC provider {string} with slug {string} for team {string} group {string} as {string}',
  async function (this: OpenCMSWorld, adminName: string, name: string, slug: string, teamName: string, group: string, teamRole: string) {
    const team = this.teams.get(teamName)!;
    await this.send(adminName, 'POST', '/api/settings/sso', {
      name,
      slug,
      preset: 'entra',
      issuer: 'https://login.microsoftonline.com/bdd-tenant/v2.0',
      clientId: 'bdd-client',
      clientSecret: 'bdd-secret',
      enabled: true,
      autoProvision: true,
      defaultOrgRole: 'member',
      groupClaim: 'groups',
      groupTeamMap: [{ group, teamId: team._id.toHexString(), teamRole }],
    });
  },
);

Then('the public SSO provider list includes {string}', async function (this: OpenCMSWorld, slug: string) {
  const res = await this.must(null, 'GET', '/api/auth/sso/providers');
  const slugs = (res.body as { slug: string }[]).map(p => p.slug);
  assert.ok(slugs.includes(slug), `Expected ${slug} in ${JSON.stringify(slugs)}`);
});

When(
  '{string} signs in through OIDC provider {string} in directory group {string}',
  async function (this: OpenCMSWorld, email: string, slug: string, group: string) {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'bdd-key', use: 'sig', alg: 'RS256' };
    let capturedNonce = '';

    setSsoHttpClient({
      async getJson<T>(url: string) {
        if (url.endsWith('/.well-known/openid-configuration')) {
          return {
            issuer: 'https://login.microsoftonline.com/bdd-tenant/v2.0',
            authorization_endpoint: 'https://login.microsoftonline.com/bdd-tenant/oauth2/v2.0/authorize',
            token_endpoint: 'https://login.microsoftonline.com/bdd-tenant/oauth2/v2.0/token',
            jwks_uri: 'https://login.microsoftonline.com/bdd-tenant/discovery/v2.0/keys',
          } satisfies OidcDiscovery as T;
        }
        if (url.endsWith('/keys')) return { keys: [jwk] } as T;
        throw new Error(`Unexpected GET ${url}`);
      },
      async postForm<T>() {
        const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'bdd-key' })).toString('base64url');
        const payload = Buffer.from(JSON.stringify({
          iss: 'https://login.microsoftonline.com/bdd-tenant/v2.0',
          aud: 'bdd-client',
          sub: `sub-${email}`,
          email,
          name: 'Sam SSO',
          nonce: capturedNonce,
          groups: [group],
          exp: Math.floor(Date.now() / 1000) + 600,
        })).toString('base64url');
        const input = `${header}.${payload}`;
        const sig = createSign('RSA-SHA256').update(input).sign(privateKey).toString('base64url');
        return { access_token: 'bdd-at', id_token: `${input}.${sig}` } satisfies OidcTokenResponse as T;
      },
    });

    const startRes = await request(app).get(`/api/auth/sso/${encodeURIComponent(slug)}/start`);
    assert.equal(startRes.status, 302, JSON.stringify(startRes.body));
    const url = new URL(startRes.headers.location as string);
    const state = url.searchParams.get('state')!;
    capturedNonce = url.searchParams.get('nonce')!;

    const cbRes = await request(app).get(`/api/auth/sso/${encodeURIComponent(slug)}/callback?code=bdd-code&state=${encodeURIComponent(state)}`);
    this.response = cbRes;
  },
);

Then('the OIDC callback redirects to {string} with a session cookie', function (this: OpenCMSWorld, targetPath: string) {
  const res = this.lastResponse();
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, targetPath);
  const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  assert.ok(cookies.some(c => c.startsWith('token=')), 'Expected token cookie');
});

Then('{string} is a {string} of team {string}', async function (this: OpenCMSWorld, email: string, teamRole: string, teamName: string) {
  const user = await collections().users.findOne({ email });
  assert.ok(user, `User ${email} not found`);
  const membership = await collections().teamMembers.findOne({ teamId: this.teams.get(teamName)!._id, userId: user._id });
  assert.equal(membership?.teamRole, teamRole);
});
