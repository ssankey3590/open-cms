// Backups of the file store (services/backup.ts): what scripts/backup.sh and restore.sh run
// inside the app image, next to mongodump / mongorestore. Round trips through both kinds
// of store the tests can run (memory and a local folder); Garage goes through the same
// FileStore interface.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BackupError, backup, readManifest, restoreFiles, verifyBackup } from '../src/services/backup';
import { dirStore, memoryStore, type FileStore } from '../src/services/storage';

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

const SAMPLE: Record<string, Buffer> = {
  'projects/p1/assets/a1/v1/original.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255, 254]),
  'projects/p1/exports/e1.pdf': Buffer.from('%PDF-1.7 exported\n'),
  'projects/p2/diagrams/abc.png': Buffer.alloc(70_000, 7),   // bigger than one read chunk
  'projects/p2/empty.txt': Buffer.alloc(0),
};

async function fill(store: FileStore, files: Record<string, Buffer>) {
  for (const [key, data] of Object.entries(files)) await store.put(key, data, 'application/octet-stream');
}

async function contents(store: FileStore): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const key of await store.list()) out[key] = sha256(await store.get(key));
  return out;
}

const DB_DUMP = Buffer.from('stand-in for mongodump --archive --gzip --oplog');

async function withDatabaseDump(dir: string, data = DB_DUMP) {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'mongo.archive.gz'), data);
}

let tmp: string;
let dir: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'opencms-backup-test-'));
  dir = path.join(tmp, 'backup');
});
afterEach(async () => { await rm(tmp, { recursive: true, force: true }); });

const stores: [string, () => Promise<FileStore>][] = [
  ['the memory store', async () => memoryStore()],
  ['a local folder', async () => dirStore(await mkdtemp(path.join(tmp, 'store-')))],
];

describe.each(stores)('backing up %s', (_name, makeStore) => {
  it('lists every object', async () => {
    const store = await makeStore();
    expect(await store.list()).toEqual([]);
    await fill(store, SAMPLE);
    expect(await store.list()).toEqual(Object.keys(SAMPLE).sort());
    expect(await store.list('projects/p2/')).toEqual(['projects/p2/diagrams/abc.png', 'projects/p2/empty.txt']);
  });

  it('brings every object back byte for byte, and removes files made since', async () => {
    const source = await makeStore();
    await fill(source, SAMPLE);
    const manifest = await backup(source, dir);
    expect(manifest.objects).toEqual({ count: 4, bytes: Object.values(SAMPLE).reduce((n, b) => n + b.length, 0) });
    expect(manifest.database).toBeNull();

    const target = await makeStore();
    await fill(target, { 'projects/p9/stray.txt': Buffer.from('made after the backup') });
    expect(await restoreFiles(target, dir)).toEqual({ restored: 4, removed: 1 });
    expect(await contents(target)).toEqual(Object.fromEntries(Object.entries(SAMPLE).map(([k, b]) => [k, sha256(b)])));
  });

  it('backs up and restores an empty store', async () => {
    const manifest = await backup(await makeStore(), dir);
    expect(manifest.objects).toEqual({ count: 0, bytes: 0 });
    expect(manifest.files).toEqual([]);
    const target = await makeStore();
    await fill(target, { 'projects/p1/x.txt': Buffer.from('x') });
    expect(await restoreFiles(target, dir)).toEqual({ restored: 0, removed: 1 });
    expect(await target.list()).toEqual([]);
  });
});

describe('the manifest', () => {
  it('records the size and sha256 of every file, the database dump included', async () => {
    const store = memoryStore();
    await fill(store, SAMPLE);
    await withDatabaseDump(dir);
    const manifest = await backup(store, dir, new Date('2026-12-05T11:00:00Z'));
    expect(manifest.format).toBe(1);
    expect(manifest.createdAt).toBe('2026-12-05T11:00:00.000Z');
    expect(manifest.database).toEqual({ path: 'mongo.archive.gz', size: DB_DUMP.length, sha256: sha256(DB_DUMP) });
    const pdf = SAMPLE['projects/p1/exports/e1.pdf']!;
    expect(manifest.files).toContainEqual({ path: 'files/projects/p1/exports/e1.pdf', size: pdf.length, sha256: sha256(pdf) });
    expect(manifest.files).toHaveLength(4);
    expect(JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'))).toEqual(manifest);
    expect(await readManifest(dir)).toEqual(manifest);
    expect(await verifyBackup(dir, { requireDatabase: true })).toEqual(manifest);
  });
});

describe('a backup that doesn\'t match its manifest', () => {
  async function made() {
    const store = memoryStore();
    await fill(store, SAMPLE);
    await backup(store, dir);
  }

  async function refused(problem: RegExp, opts?: { requireDatabase?: boolean }) {
    const err = await verifyBackup(dir, opts).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BackupError);
    expect((err as Error).message).toMatch(problem);
    // Restoring refuses too, before it touches the store.
    const target = memoryStore();
    await fill(target, { 'projects/p1/keep.txt': Buffer.from('still here') });
    await expect(restoreFiles(target, dir, opts)).rejects.toBeInstanceOf(BackupError);
    expect(await target.list()).toEqual(['projects/p1/keep.txt']);
  }

  it('is refused when a file was changed', async () => {
    await made();
    await writeFile(path.join(dir, 'files/projects/p1/exports/e1.pdf'), '%PDF-1.7 exported?\n');   // same size
    await refused(/changed: files\/projects\/p1\/exports\/e1\.pdf/);
  });

  it('is refused when a file is missing', async () => {
    await made();
    await unlink(path.join(dir, 'files/projects/p2/empty.txt'));
    await refused(/missing: files\/projects\/p2\/empty\.txt/);
  });

  it('is refused when it holds a file the manifest doesn\'t list', async () => {
    await made();
    await writeFile(path.join(dir, 'files/projects/p1/extra.txt'), 'slipped in');
    await refused(/not in the manifest: files\/projects\/p1\/extra\.txt/);
  });

  it('is refused without a manifest', async () => {
    await made();
    await unlink(path.join(dir, 'manifest.json'));
    await refused(/no manifest/i);
  });

  it('is refused when the manifest names a path outside the backup', async () => {
    await made();
    const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
    manifest.files.push({ path: 'files/../../etc/passwd', size: 1, sha256: '0'.repeat(64) });
    await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
    await refused(/not a backup file: files\/\.\.\/\.\.\/etc\/passwd/);
  });

  it('is refused for a restore when the database dump is missing', async () => {
    await made();
    await expect(verifyBackup(dir)).resolves.toBeTruthy();
    await refused(/no database dump/i, { requireDatabase: true });
  });

  it('is refused when the database dump was changed', async () => {
    const store = memoryStore();
    await fill(store, SAMPLE);
    await withDatabaseDump(dir);
    await backup(store, dir);
    await writeFile(path.join(dir, 'mongo.archive.gz'), Buffer.concat([DB_DUMP, Buffer.from('!')]));
    await refused(/changed: mongo\.archive\.gz/, { requireDatabase: true });
  });
});
