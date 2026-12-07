// Backups of the file store, with a manifest of every file in a backup folder (docs/design.md
// "Operations"). scripts/backup.sh dumps the database into the folder first
// (mongo.archive.gz), then runs `backup` (dist/backup.js), which copies every object of the
// app's FileStore into files/<key> and writes manifest.json: the size and sha256 of every
// file, the dump included. scripts/restore.sh runs `verify` before it touches anything, and
// `restore` puts the files back. A backup that doesn't match its manifest is refused whole,
// so a damaged or incomplete one is never half restored.
//
// Going through FileStore means the same code backs up Garage and the local STORAGE_DIR.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isSafeKey, type FileStore } from './storage';

export const MANIFEST_FILE = 'manifest.json';
export const DATABASE_FILE = 'mongo.archive.gz';
export const FILES_DIR = 'files';
const FORMAT = 1;

export interface BackupFile { path: string; size: number; sha256: string }

export interface BackupManifest {
  format: typeof FORMAT;
  createdAt: string;
  // The file store's objects: how many and their total size.
  objects: { count: number; bytes: number };
  // mongodump's archive, when the backup has one (backup.sh always makes it).
  database: BackupFile | null;
  // Every object, as files/<key>, sorted by path.
  files: BackupFile[];
}

// A backup that can't be used, with every problem found (one per line).
export class BackupError extends Error {
  constructor(readonly problems: string[]) {
    super(`The backup can't be used:\n${problems.map(p => `  ${p}`).join('\n')}`);
    this.name = 'BackupError';
  }
}

const keyOf = (file: string) => file.slice(FILES_DIR.length + 1);

// What a manifest may name: the dump or files/<a storage key>. Anything else (absolute
// paths, `..`) would reach outside the backup.
function isBackupPath(p: string): boolean {
  return p === DATABASE_FILE || (p.startsWith(`${FILES_DIR}/`) && isSafeKey(keyOf(p)));
}

async function describeFile(dir: string, rel: string): Promise<BackupFile> {
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(path.join(dir, rel)) as AsyncIterable<Buffer>) {
    hash.update(chunk);
    size += chunk.length;
  }
  return { path: rel, size, sha256: hash.digest('hex') };
}

// Every file in the folder except the manifest, as posix paths relative to it.
async function filesIn(dir: string): Promise<string[]> {
  const found = await readdir(dir, { recursive: true, withFileTypes: true });
  return found
    .filter(d => !d.isDirectory())
    .map(d => path.relative(dir, path.join(d.parentPath, d.name)).split(path.sep).join('/'))
    .filter(p => p !== MANIFEST_FILE)
    .sort();
}

// Copies every object into dir/files/ and writes the manifest. The folder may already hold
// the database dump; it's described in the manifest too.
export async function backup(store: FileStore, dir: string, now = new Date()): Promise<BackupManifest> {
  await mkdir(path.join(dir, FILES_DIR), { recursive: true });
  for (const key of await store.list()) {
    const target = path.join(dir, FILES_DIR, key);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, await store.get(key));
  }
  const described = await Promise.all((await filesIn(dir)).map(p => describeFile(dir, p)));
  const files = described.filter(f => f.path !== DATABASE_FILE);
  const manifest: BackupManifest = {
    format: FORMAT,
    createdAt: now.toISOString(),
    objects: { count: files.length, bytes: files.reduce((n, f) => n + f.size, 0) },
    database: described.find(f => f.path === DATABASE_FILE) ?? null,
    files,
  };
  await writeFile(path.join(dir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

export async function readManifest(dir: string): Promise<BackupManifest> {
  let text: string;
  try {
    text = await readFile(path.join(dir, MANIFEST_FILE), 'utf8');
  } catch {
    throw new BackupError([`no manifest: ${MANIFEST_FILE} is missing`]);
  }
  try {
    return JSON.parse(text) as BackupManifest;
  } catch {
    throw new BackupError([`no manifest: ${MANIFEST_FILE} isn't valid JSON`]);
  }
}

// Checks every file against the manifest: nothing missing, changed or added. Returns the
// manifest, or throws a BackupError listing every problem.
export async function verifyBackup(dir: string, opts: { requireDatabase?: boolean } = {}): Promise<BackupManifest> {
  const manifest = await readManifest(dir);
  if (manifest.format !== FORMAT || !Array.isArray(manifest.files)) {
    throw new BackupError([`no manifest OpenCMS can read (format ${String(manifest.format)})`]);
  }
  const listed = [...(manifest.database ? [manifest.database] : []), ...manifest.files];
  const problems: string[] = [];
  if (opts.requireDatabase && !manifest.database) problems.push(`no database dump: the manifest doesn't list ${DATABASE_FILE}`);

  const present = new Set(await filesIn(dir));
  for (const f of listed) {
    if (!isBackupPath(f.path)) { problems.push(`not a backup file: ${f.path}`); continue; }
    if (!present.has(f.path)) { problems.push(`missing: ${f.path}`); continue; }
    const actual = await describeFile(dir, f.path);
    if (actual.size !== f.size || actual.sha256 !== f.sha256) problems.push(`changed: ${f.path}`);
  }
  const names = new Set(listed.map(f => f.path));
  for (const p of present) if (!names.has(p)) problems.push(`not in the manifest: ${p}`);

  if (problems.length) throw new BackupError(problems);
  return manifest;
}

// Makes the store hold exactly the backup's objects: checks the backup first (nothing is
// touched if it doesn't match), removes objects it doesn't have, writes every one of its
// objects, then reads each back to check it arrived intact.
export async function restoreFiles(store: FileStore, dir: string, opts: { requireDatabase?: boolean } = {}): Promise<{ restored: number; removed: number }> {
  const manifest = await verifyBackup(dir, opts);
  const keep = new Set(manifest.files.map(f => keyOf(f.path)));
  let removed = 0;
  for (const key of await store.list()) {
    if (keep.has(key)) continue;
    await store.delete(key);
    removed++;
  }
  for (const f of manifest.files) {
    // The store keeps no content type that the app reads back (it serves files with the
    // type recorded in the database), so any will do.
    await store.put(keyOf(f.path), await readFile(path.join(dir, f.path)), 'application/octet-stream');
  }
  const problems: string[] = [];
  for (const f of manifest.files) {
    const data = await store.get(keyOf(f.path)).catch(() => null);
    if (!data) problems.push(`not restored: ${f.path}`);
    else if (data.length !== f.size || createHash('sha256').update(data).digest('hex') !== f.sha256) problems.push(`restored wrong: ${f.path}`);
  }
  // The backup was fine: the store is what failed.
  if (problems.length) throw new Error(`The file store didn't keep what was restored:\n${problems.map(p => `  ${p}`).join('\n')}`);
  return { restored: manifest.files.length, removed };
}
