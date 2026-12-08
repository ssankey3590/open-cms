// Brings up a throwaway copy of the whole app for the browser tests:
// in-memory MongoDB replica set → seed → client built to a temp dir → API (from
// TypeScript source) serving that build on a free port, so browser and API share
// one origin as in production.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { build } from 'vite';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    baseUrl: string;
    drawio: boolean;   // whether diagram fields work (draw.io's files were found)
    mongoUri: string;  // the test server's database, for db.ts
    mongoDb: string;
  }
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSX_CLI = createRequire(import.meta.url).resolve('tsx/cli');

// draw.io's webapp, for diagram fields: DRAWIO_DIR, or ./drawio, where scripts/drawio.sh
// (and CI's drawio-files job) copy it out of the pinned draw.io image.
const DRAWIO_DIR = process.env.DRAWIO_DIR || path.resolve(ROOT, 'drawio');
const HAS_DRAWIO = existsSync(path.join(DRAWIO_DIR, 'export3.html'));

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer().listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    }).on('error', reject);
  });
}

// Runs a server script with tsx, the same way `npm run <script> --workspace=server` does.
function tsx(script: string, env: NodeJS.ProcessEnv): ChildProcess {
  return spawn(process.execPath, [TSX_CLI, '--conditions=source', script], {
    cwd: path.join(ROOT, 'server'),
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function collectOutput(child: ChildProcess): () => string {
  let out = '';
  child.stdout?.on('data', d => (out += d));
  child.stderr?.on('data', d => (out += d));
  return () => out;
}

async function waitForHealth(url: string, api: ChildProcess, output: () => string) {
  for (let i = 0; i < 120; i++) {
    if (api.exitCode !== null) throw new Error(`API exited during startup:\n${output()}`);
    try {
      if ((await fetch(`${url}/api/health`)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`API did not become healthy:\n${output()}`);
}

export default async function setup(project: TestProject) {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  const clientDist = await mkdtemp(path.join(os.tmpdir(), 'opencms-e2e-client-'));
  const storageDir = await mkdtemp(path.join(os.tmpdir(), 'opencms-e2e-files-'));
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  const env: NodeJS.ProcessEnv = {
    MONGODB_URI: mongo.getUri(),
    MONGODB_DB: 'e2e',
    JWT_SECRET: 'e2e-only-secret',
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',   // plain HTTP
    PORT: String(port),
    CLIENT_DIST_DIR: clientDist,
    STORAGE_DIR: storageDir,   // exported files; no Garage needed
    GARAGE_ENDPOINT: '',
    WEBHOOK_ALLOW_PRIVATE_URLS: 'true',   // the tests' webhook receiver runs on localhost
    DRAWIO_DIR: HAS_DRAWIO ? DRAWIO_DIR : '',
  };

  const seed = tsx('src/seed.ts', env);
  const seedOutput = collectOutput(seed);
  const [code] = await new Promise<[number | null]>(resolve => seed.on('exit', c => resolve([c])));
  if (code !== 0) throw new Error(`Seeding failed:\n${seedOutput()}`);

  await build({
    root: path.join(ROOT, 'client'),
    configFile: path.join(ROOT, 'client', 'vite.config.ts'),
    build: { outDir: clientDist, emptyOutDir: true },
    logLevel: 'warn',
  });

  const api = tsx('src/index.ts', env);
  const apiOutput = collectOutput(api);
  await waitForHealth(baseUrl, api, apiOutput);

  project.provide('baseUrl', baseUrl);
  project.provide('drawio', HAS_DRAWIO);
  project.provide('mongoUri', mongo.getUri());
  project.provide('mongoDb', env.MONGODB_DB!);

  return async () => {
    api.kill('SIGTERM');
    await mongo.stop();
    await rm(clientDist, { recursive: true, force: true });
    await rm(storageDir, { recursive: true, force: true });
  };
}
