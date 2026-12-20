import { createSign, generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { collections } from '../src/db/mongo';
import { decryptSecret, encryptSecret } from '../src/services/secretBox';
import { totpCode, verifyTotp } from '../src/services/mfa';
import { setSsoHttpClient, type OidcDiscovery, type OidcTokenResponse } from '../src/services/sso';
import { api, app, cookieFor, createTeam, createUser, PASSWORD } from './helpers';

afterEach(() => {
  setSsoHttpClient(null);
});

function signRs256Jwt(payload: Record<string, unknown>, privateKey: ReturnType<typeof generateKeyPairSync>['privateKey'], kid = 'key-1'): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const input = `${header}.${body}`;
  const sig = createSign('RSA-SHA256').update(input).sign(privateKey).toString('base64url');
  return `${input}.${sig}`;
}

describe('Enterprise identity — secretBox & TOTP MFA', () => {
  it('encrypts and decrypts secrets at rest and rejects tampering', () => {
    const sealed = encryptSecret('super-secret-client-key');
    expect(sealed).not.toContain('super-secret-client-key');
    expect(decryptSecret(sealed)).toBe('super-secret-client-key');
    expect(() => decryptSecret(`${sealed}x`)).toThrow();
  });

  it('enrolls MFA, enforces two-step login with TOTP and single-use recovery codes, and supports admin reset', async () => {
    const admin = await createUser({ email: 'admin@test.dev', orgRole: 'org_admin' });
    const member = await createUser({ email: 'member@test.dev', orgRole: 'member' });
    const memberCookie = await cookieFor(member);
    const adminCookie = await cookieFor(admin);

    // Initially disabled
    const status0 = await api().get('/api/account/mfa').set('Cookie', memberCookie).expect(200);
    expect(status0.body).toEqual({ enabled: false, enabledAt: null, recoveryCodesRemaining: 0 });

    // Start setup
    const setup = await api().post('/api/account/mfa/setup').set('Cookie', memberCookie).expect(200);
    expect(setup.body.secret).toMatch(/^[A-Z2-7]+$/);
    expect(setup.body.otpauthUri).toContain('otpauth://totp/OpenCMS:member%40test.dev');

    // Wrong code is rejected
    await api().post('/api/account/mfa/confirm').set('Cookie', memberCookie).send({ code: '000000' }).expect(400);

    // Valid TOTP code confirms enrollment and returns 8 recovery codes once
    const validCode = totpCode(setup.body.secret);
    expect(verifyTotp(setup.body.secret, validCode)).toBe(true);
    const confirmed = await api().post('/api/account/mfa/confirm').set('Cookie', memberCookie).send({ code: validCode }).expect(200);
    expect(confirmed.body.enabled).toBe(true);
    expect(confirmed.body.recoveryCodes).toHaveLength(8);

    // Login now requires MFA challenge
    const loginStep1 = await request(app)
      .post('/api/auth/login')
      .send({ email: member.email, password: PASSWORD })
      .expect(200);
    expect(loginStep1.body.mfaRequired).toBe(true);
    expect(loginStep1.body.challengeToken).toBeTruthy();
    expect(loginStep1.headers['set-cookie']).toBeUndefined();

    // Wrong MFA code is refused
    await request(app)
      .post('/api/auth/mfa/verify')
      .send({ challengeToken: loginStep1.body.challengeToken, code: '999999' })
      .expect(401);

    // Valid TOTP code completes sign-in and sets cookies
    const loginStep2 = await request(app)
      .post('/api/auth/mfa/verify')
      .send({ challengeToken: loginStep1.body.challengeToken, code: totpCode(setup.body.secret) })
      .expect(200);
    expect(loginStep2.body.user.mfaEnabled).toBe(true);
    expect(loginStep2.body.usedRecoveryCode).toBe(false);
    expect(loginStep2.headers['set-cookie']?.some((c: string) => c.startsWith('token='))).toBe(true);

    // Single-use recovery code works once, then fails on reuse
    const loginRecovery1 = await request(app)
      .post('/api/auth/login')
      .send({ email: member.email, password: PASSWORD })
      .expect(200);
    const recoveryCode = confirmed.body.recoveryCodes[0] as string;
    const recoveryVerify = await request(app)
      .post('/api/auth/mfa/verify')
      .send({ challengeToken: loginRecovery1.body.challengeToken, code: recoveryCode })
      .expect(200);
    expect(recoveryVerify.body.usedRecoveryCode).toBe(true);

    const loginRecovery2 = await request(app)
      .post('/api/auth/login')
      .send({ email: member.email, password: PASSWORD })
      .expect(200);
    await request(app)
      .post('/api/auth/mfa/verify')
      .send({ challengeToken: loginRecovery2.body.challengeToken, code: recoveryCode })
      .expect(401);

    // Admin sees mfaEnabled and can reset MFA for a locked-out user
    const usersRes = await api().get('/api/users').set('Cookie', adminCookie).expect(200);
    const listedMember = (usersRes.body as { email: string; mfaEnabled: boolean }[]).find(u => u.email === member.email);
    expect(listedMember?.mfaEnabled).toBe(true);

    const resetRes = await api().delete(`/api/users/${member._id.toHexString()}/mfa`).set('Cookie', adminCookie).expect(200);
    expect(resetRes.body.mfaEnabled).toBe(false);

    // Login no longer asks for MFA
    const directLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: member.email, password: PASSWORD })
      .expect(200);
    expect(directLogin.body.mfaRequired).toBeUndefined();
    expect(directLogin.body.user.mfaEnabled).toBe(false);
  });

  it('allows regenerating recovery codes and disabling own MFA', async () => {
    const member = await createUser({ email: 'self@test.dev', orgRole: 'member' });
    const cookie = await cookieFor(member);
    const { body: { secret } } = await api().post('/api/account/mfa/setup').set('Cookie', cookie).expect(200);
    await api().post('/api/account/mfa/confirm').set('Cookie', cookie).send({ code: totpCode(secret) }).expect(200);

    const regen = await api()
      .post('/api/account/mfa/recovery-codes')
      .set('Cookie', cookie)
      .send({ password: PASSWORD, code: totpCode(secret) })
      .expect(200);
    expect(regen.body.recoveryCodes).toHaveLength(8);

    const disabled = await api()
      .delete('/api/account/mfa')
      .set('Cookie', cookie)
      .send({ password: PASSWORD, code: totpCode(secret) })
      .expect(200);
    expect(disabled.body.enabled).toBe(false);
  });
});

describe('Enterprise identity — SSO / OIDC', () => {
  it('manages OIDC providers, runs PKCE + JWKS callback with JIT provisioning and group-to-team sync', async () => {
    const admin = await createUser({ email: 'admin@corp.test', orgRole: 'org_admin' });
    const member = await createUser({ email: 'member@corp.test', orgRole: 'member' });
    const team = await createTeam([[admin, 'team_owner']]);
    const adminCookie = await cookieFor(admin);
    const memberCookie = await cookieFor(member);

    // Non-admin cannot manage SSO providers
    await api().get('/api/settings/sso').set('Cookie', memberCookie).expect(403);

    // Create Entra ID provider with group mapping
    const created = await api()
      .post('/api/settings/sso')
      .set('Cookie', adminCookie)
      .send({
        name: 'Contoso Entra ID',
        slug: 'contoso-entra',
        preset: 'entra',
        issuer: 'https://login.microsoftonline.com/tenant-123/v2.0',
        clientId: 'client-abc',
        clientSecret: 'super-secret-value',
        autoProvision: true,
        defaultOrgRole: 'member',
        groupClaim: 'groups',
        groupTeamMap: [{ group: 'cms-editors', teamId: team._id.toHexString(), teamRole: 'team_admin' }],
      })
      .expect(201);

    expect(created.body.hasClientSecret).toBe(true);
    expect(JSON.stringify(created.body)).not.toContain('super-secret-value');

    // Public list shows enabled providers
    const pub = await request(app).get('/api/auth/sso/providers').expect(200);
    expect(pub.body).toEqual([
      { id: created.body.id, name: 'Contoso Entra ID', slug: 'contoso-entra', preset: 'entra' },
    ]);

    // Set up deterministic OIDC provider with real RSA keypair + JWKS
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'key-1', use: 'sig', alg: 'RS256' };
    let capturedNonce = '';

    setSsoHttpClient({
      async getJson<T>(url: string) {
        if (url.endsWith('/.well-known/openid-configuration')) {
          return {
            issuer: 'https://login.microsoftonline.com/tenant-123/v2.0',
            authorization_endpoint: 'https://login.microsoftonline.com/tenant-123/oauth2/v2.0/authorize',
            token_endpoint: 'https://login.microsoftonline.com/tenant-123/oauth2/v2.0/token',
            jwks_uri: 'https://login.microsoftonline.com/tenant-123/discovery/v2.0/keys',
          } satisfies OidcDiscovery as T;
        }
        if (url.endsWith('/keys')) {
          return { keys: [jwk] } as T;
        }
        throw new Error(`Unexpected GET ${url}`);
      },
      async postForm<T>(_url: string, params: Record<string, string>) {
        expect(params.client_secret).toBe('super-secret-value');
        expect(params.code).toBe('auth-code-123');
        expect(params.code_verifier).toBeTruthy();
        const idToken = signRs256Jwt(
          {
            iss: 'https://login.microsoftonline.com/tenant-123/v2.0',
            aud: 'client-abc',
            sub: 'entra-sub-42',
            email: 'new.editor@corp.test',
            name: 'New Editor',
            nonce: capturedNonce,
            groups: ['cms-editors'],
            exp: Math.floor(Date.now() / 1000) + 600,
          },
          privateKey,
        );
        return { access_token: 'at-123', id_token: idToken } satisfies OidcTokenResponse as T;
      },
    });

    // Step 1: start redirects to Entra authorize endpoint with PKCE + state + nonce
    const startRes = await request(app).get('/api/auth/sso/contoso-entra/start').expect(302);
    const redirectUrl = new URL(startRes.headers.location as string);
    expect(redirectUrl.origin).toBe('https://login.microsoftonline.com');
    const state = redirectUrl.searchParams.get('state')!;
    capturedNonce = redirectUrl.searchParams.get('nonce')!;
    expect(state).toBeTruthy();
    expect(capturedNonce).toBeTruthy();
    expect(redirectUrl.searchParams.get('code_challenge')).toBeTruthy();
    expect(redirectUrl.searchParams.get('code_challenge_method')).toBe('S256');

    // Step 2: callback exchanges code, verifies JWKS signature, JIT-provisions user, syncs team, sets session cookies
    const cbRes = await request(app)
      .get(`/api/auth/sso/contoso-entra/callback?code=auth-code-123&state=${encodeURIComponent(state)}`)
      .expect(302);
    expect(cbRes.headers.location).toBe('/');
    const cookies = ([] as string[]).concat(cbRes.headers['set-cookie'] ?? []);
    expect(cookies.some(c => c.startsWith('token='))).toBe(true);
    expect(cookies.some(c => c.startsWith('csrf_token='))).toBe(true);

    // Verify user was provisioned and added to team as team_admin
    const provisioned = await collections().users.findOne({ email: 'new.editor@corp.test' });
    expect(provisioned?.name).toBe('New Editor');
    const membership = await collections().teamMembers.findOne({ teamId: team._id, userId: provisioned!._id });
    expect(membership?.teamRole).toBe('team_admin');

    // Replaying the same state is rejected
    await request(app)
      .get(`/api/auth/sso/contoso-entra/callback?code=auth-code-123&state=${encodeURIComponent(state)}`)
      .set('Accept', 'application/json')
      .expect(401);

    // Update & delete provider
    const updated = await api()
      .put(`/api/settings/sso/${created.body.id}`)
      .set('Cookie', adminCookie)
      .send({ enabled: false })
      .expect(200);
    expect(updated.body.enabled).toBe(false);
    expect(updated.body.hasClientSecret).toBe(true);

    await api().delete(`/api/settings/sso/${created.body.id}`).set('Cookie', adminCookie).expect(204);
  });
});
