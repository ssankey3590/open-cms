import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { inlineScriptHashes } from '../src/http/securityHeaders';

const THEME_SCRIPT = "\n      (function () { document.documentElement.classList.add('light'); })();\n    ";
const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;

function clientDist(html: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cms-headers-'));
  fs.writeFileSync(path.join(dir, 'index.html'), html);
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'assets', 'index-abc.js'), 'console.log(1)');
  return dir;
}

const INDEX = `<!doctype html><html><head><title>CMS</title><script>${THEME_SCRIPT}</script>` +
  '<script type="module" crossorigin src="/assets/index-abc.js"></script></head><body></body></html>';

function expectAppHeaders(headers: Record<string, string>) {
  expect(headers).toMatchObject({
    'x-frame-options': 'SAMEORIGIN',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'cross-origin-opener-policy': 'same-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  });
  const csp = headers['content-security-policy'];
  for (const directive of [
    "default-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",   // Vite inlines small font files as data: URLs
    "frame-src 'self' https: http:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ]) expect(csp.split('; ')).toContain(directive);
}

afterEach(() => {
  delete process.env.CLIENT_DIST_DIR;
  delete process.env.COOKIE_SECURE;
  delete process.env.DRAWIO_DIR;
});

describe('inlineScriptHashes', () => {
  it('hashes each inline script exactly as written and skips scripts with a src', () => {
    expect(inlineScriptHashes(INDEX)).toEqual([sha256(THEME_SCRIPT)]);
    expect(inlineScriptHashes('<script src="/a.js"></script>')).toEqual([]);
  });

  it('ends a script at every end tag a browser accepts, and only there', () => {
    expect(inlineScriptHashes('<script>a()</script >')).toEqual([sha256('a()')]);
    expect(inlineScriptHashes('<SCRIPT>b()</Script\n data-x="1">')).toEqual([sha256('b()')]);
    expect(inlineScriptHashes('<script>c("</scripts>")</script/>')).toEqual([sha256('c("</scripts>")')]);
  });
});

describe('security headers', () => {
  it('are sent on API answers', async () => {
    const res = await request(createApp()).get('/api/health');
    expectAppHeaders(res.headers);
    expect(res.headers['content-security-policy'].split('; ')).toContain("script-src 'self'");
  });

  it('are sent with the built client, allowing only its own inline theme script', async () => {
    process.env.CLIENT_DIST_DIR = clientDist(INDEX);
    const app = createApp();
    for (const url of ['/', '/projects/abc', '/assets/index-abc.js']) {
      const res = await request(app).get(url);
      expect(res.status).toBe(200);
      expectAppHeaders(res.headers);
      expect(res.headers['content-security-policy'].split('; ')).toContain(`script-src 'self' ${sha256(THEME_SCRIPT)}`);
    }
  });

  it('send HSTS only when cookies are secure (HTTPS)', async () => {
    expect((await request(createApp()).get('/api/health')).headers['strict-transport-security']).toBeUndefined();
    process.env.COOKIE_SECURE = 'true';
    expect((await request(createApp()).get('/api/health')).headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
    process.env.COOKIE_SECURE = 'false';
    expect((await request(createApp()).get('/api/health')).headers['strict-transport-security']).toBeUndefined();
  });

  it('leave the Delivery API open to any website', async () => {
    const res = await request(createApp()).options('/v1/delivery/entries').set('Origin', 'https://example.com');
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.headers['x-frame-options']).toBeUndefined();
    expect(res.headers['content-security-policy']).toBeUndefined();
  });

  it('leave the draw.io editor its own policy', async () => {
    const drawio = fs.mkdtempSync(path.join(os.tmpdir(), 'cms-drawio-'));
    fs.writeFileSync(path.join(drawio, 'index.html'), '<!doctype html>');
    process.env.DRAWIO_DIR = drawio;
    process.env.CLIENT_DIST_DIR = clientDist(INDEX);
    const res = await request(createApp()).get('/drawio/index.html');
    expect(res.status).toBe(200);
    expect(res.headers['content-security-policy']).toContain("'unsafe-eval'");
    expect(res.headers['x-frame-options']).toBeUndefined();
    expect(res.headers['referrer-policy']).toBeUndefined();
  });
});
