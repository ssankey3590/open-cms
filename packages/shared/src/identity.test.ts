import { describe, expect, it } from 'vitest';
import {
  buildOtpauthUri,
  isRecoveryCodeFormat,
  isTotpCodeFormat,
  isValidSsoSlug,
  normalizeIssuer,
  normalizeMfaCode,
  ssoIssuerProblem,
} from './identity';

describe('identity helpers', () => {
  it('validates SSO slugs strictly in linear time', () => {
    expect(isValidSsoSlug('okta')).toBe(true);
    expect(isValidSsoSlug('entra-prod-1')).toBe(true);
    expect(isValidSsoSlug('a')).toBe(true);
    expect(isValidSsoSlug('')).toBe(false);
    expect(isValidSsoSlug('-bad')).toBe(false);
    expect(isValidSsoSlug('bad-')).toBe(false);
    expect(isValidSsoSlug('BadCase')).toBe(false);
    expect(isValidSsoSlug('a'.repeat(51))).toBe(false);
  });

  it('validates OIDC issuer URLs and strips trailing slashes', () => {
    expect(ssoIssuerProblem('https://login.microsoftonline.com/tenant/v2.0')).toBeNull();
    expect(ssoIssuerProblem('http://idp.local/oidc')).toMatch(/https/i);
    expect(ssoIssuerProblem('http://idp.local/oidc', true)).toBeNull();
    expect(ssoIssuerProblem('https://user:pass@idp.example.com')).toMatch(/credentials/i);
    expect(ssoIssuerProblem('https://idp.example.com?foo=bar')).toMatch(/query/i);
    expect(normalizeIssuer('https://idp.example.com///')).toBe('https://idp.example.com');
  });

  it('builds a standard otpauth URI', () => {
    const uri = buildOtpauthUri({ issuer: 'OpenCMS', accountName: 'ada@example.com', secret: 'JBSWY3DPEHPK3PXP' });
    expect(uri).toBe('otpauth://totp/OpenCMS:ada%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=OpenCMS&algorithm=SHA1&digits=6&period=30');
  });

  it('normalizes and classifies TOTP and recovery codes', () => {
    expect(normalizeMfaCode(' 123 456 ')).toBe('123456');
    expect(isTotpCodeFormat('123 456')).toBe(true);
    expect(isTotpCodeFormat('12345')).toBe(false);
    expect(isRecoveryCodeFormat('ab12c-34de5')).toBe(true);
    expect(isRecoveryCodeFormat('not-a-code')).toBe(false);
  });
});
