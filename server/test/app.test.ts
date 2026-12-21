import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';

describe('GET /api/health', () => {
  afterEach(() => {
    delete process.env.APP_VERSION;
  });

  it('reports ok and "dev" when no version is baked in', async () => {
    const res = await request(createApp()).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', version: 'dev' });
  });

  it('reports the image version from APP_VERSION', async () => {
    process.env.APP_VERSION = '1.2.3';
    const res = await request(createApp()).get('/api/health');
    expect(res.body.version).toBe('1.2.3');
  });
});

describe('serving the built client', () => {
  const clientDist = fs.mkdtempSync(path.join(os.tmpdir(), 'cms-client-'));
  fs.writeFileSync(path.join(clientDist, 'index.html'), '<!doctype html><title>CMS</title>');

  afterEach(() => {
    delete process.env.CLIENT_DIST_DIR;
  });

  it('returns index.html for client-side routes so a refresh works', async () => {
    process.env.CLIENT_DIST_DIR = clientDist;
    const res = await request(createApp()).get('/dashboard');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<title>CMS</title>');
  });

  it('returns a JSON 404 for unknown API routes instead of index.html', async () => {
    process.env.CLIENT_DIST_DIR = clientDist;
    const res = await request(createApp()).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Endpoint not found' });
  });

  it('does not serve the client when CLIENT_DIST_DIR is unset (host-based dev)', async () => {
    const res = await request(createApp()).get('/dashboard');
    expect(res.status).toBe(404);
  });
});
