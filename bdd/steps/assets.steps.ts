// The asset library: uploading files (checked against their declared type), their
// details, replacing them, signed public URLs and deleting.
//
// Files are made in code from their name's extension: .png/.jpg/.gif/.webp are real
// images (64 × 48 pixels unless the step says otherwise), .pdf a minimal PDF, .docx /
// .xlsx / .pptx a zip, .txt / .csv UTF-8 text. An uploaded file is remembered by its
// name: {var:team.png} is its asset id.
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import JSZip from 'jszip';
import sharp from 'sharp';
import request from 'supertest';
import { ASSET_TYPES } from '@opencms/shared';
import { assert, valueAt } from '../support/expect';
import { app, type OpenCMSWorld } from '../support/world';

const TYPE_BY_EXT: Record<string, string> = Object.fromEntries(
  Object.entries(ASSET_TYPES).map(([type, t]) => [t.ext, type]).concat([['jpeg', 'image/jpeg']]),
);

const extOf = (name: string) => name.toLowerCase().split('.').pop() ?? '';

async function image(format: 'png' | 'jpeg' | 'gif' | 'webp' | 'avif', width = 64, height = 48): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: '#1a5276' } }).toFormat(format).toBuffer();
}

async function officeFile(): Promise<Buffer> {
  return new JSZip().file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
    .generateAsync({ type: 'nodebuffer' });
}

const PDF = () => Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
const MEDIA_BYTES: Record<string, () => Buffer> = {
  mp4: () => Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypisom\x00\x00\x02\x00isommp41', 'ascii')]),
  webm: () => Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01]),
  mp3: () => Buffer.concat([Buffer.from('ID3', 'ascii'), Buffer.from([0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])]),
  ogg: () => Buffer.concat([Buffer.from('OggS', 'ascii'), Buffer.alloc(16)]),
  wav: () => Buffer.concat([Buffer.from('RIFF', 'ascii'), Buffer.from([0x24, 0x00, 0x00, 0x00]), Buffer.from('WAVEfmt ', 'ascii'), Buffer.alloc(16)]),
};

async function fileFor(name: string, width?: number, height?: number): Promise<{ data: Buffer; type: string }> {
  const ext = extOf(name);
  const type = TYPE_BY_EXT[ext];
  if (!type) throw new Error(`Can't make a "${name}": unsupported extension "${ext}"`);
  if (type.startsWith('image/')) return { data: await image(ext === 'jpg' ? 'jpeg' : ext as 'png', width, height), type };
  if (MEDIA_BYTES[ext]) return { data: MEDIA_BYTES[ext]!(), type };
  if (type === 'application/pdf') return { data: PDF(), type };
  if (type.startsWith('text/')) return { data: Buffer.from(ext === 'csv' ? 'Item,Cost\nTea,2.50\n' : 'Meeting notes: café at ten.\n', 'utf8'), type };
  return { data: await officeFile(), type };
}

// What the declared type says it is doesn't decide what the content is.
const CONTENTS: Record<string, () => Buffer | Promise<Buffer>> = {
  'a PNG image': () => image('png'),
  'a JPEG image': () => image('jpeg'),
  'a damaged PNG image': async () => {
    // A good header with broken image data after it (bytes flipped inside the IDAT chunk).
    const png = Buffer.from(await image('png'));
    for (let i = png.length - 30; i < png.length - 16; i++) png[i] = png[i]! ^ 0xff;
    return png;
  },
  'a PDF': PDF,
  'a Word document': officeFile,
  'plain text': () => Buffer.from('Just some words.\n', 'utf8'),
  'Windows-encoded text': () => Buffer.from('Caf\xe9 au lait\r\n', 'latin1'),
  'text with a null byte': () => Buffer.from('a\u0000b', 'utf8'),
  'an SVG drawing': () => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', 'utf8'),
  'an HTML page': () => Buffer.from('<!doctype html><script>alert(1)</script>', 'utf8'),
};

function remember(world: OpenCMSWorld, name: string, asset: { id: string; publicUrl: string }) {
  world.vars.set(name, asset.id);
  world.vars.set(`public URL of ${name}`, asset.publicUrl);
}

function assetId(world: OpenCMSWorld, name: string): string {
  const id = world.vars.get(name);
  if (typeof id !== 'string') throw new Error(`No file "${name}" has been uploaded in this scenario`);
  return id;
}

function publicUrl(world: OpenCMSWorld, name: string): string {
  assetId(world, name);
  return String(world.vars.get(`public URL of ${name}`));
}

async function upload(world: OpenCMSWorld, actor: string, name: string, data: Buffer, type: string, must = false) {
  const opts = { headers: { 'Content-Type': type, 'X-Filename': encodeURIComponent(name) }, raw: data };
  const res = must
    ? await world.must(actor, 'POST', world.projectPath('/assets'), undefined, opts)
    : await world.send(actor, 'POST', world.projectPath('/assets'), undefined, opts);
  if (res.status === 201) remember(world, name, res.body);
  return res;
}

// ── Uploading ───────────────────────────────────────────────────────────────────────

Given('{string} has uploaded the file {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  const { data, type } = await fileFor(name);
  await upload(this, actor, name, data, type, true);
});

Given('{string} has uploaded the file {string}, {int} by {int} pixels', async function (this: OpenCMSWorld, actor: string, name: string, width: number, height: number) {
  const { data, type } = await fileFor(name, width, height);
  await upload(this, actor, name, data, type, true);
});

When('{string} uploads {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  const { data, type } = await fileFor(name);
  await upload(this, actor, name, data, type);
});

When('{string} uploads {string}, {int} by {int} pixels', async function (this: OpenCMSWorld, actor: string, name: string, width: number, height: number) {
  const { data, type } = await fileFor(name, width, height);
  await upload(this, actor, name, data, type);
});

When('{string} uploads {string} declared as {string}, holding {string}', async function (this: OpenCMSWorld, actor: string, name: string, type: string, content: string) {
  const make = CONTENTS[content];
  if (!make) throw new Error(`Unknown content "${content}" (${Object.keys(CONTENTS).join(', ')})`);
  await upload(this, actor, name, await make(), type);
});

// ── Details ─────────────────────────────────────────────────────────────────────────

When('{string} opens the details of {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await this.sendInProject(actor, 'GET', `/assets/${assetId(this, name)}`);
});

When('{string} gives {string} the title {string} and the alt text {string}', async function (this: OpenCMSWorld, actor: string, name: string, title: string, alt: string) {
  await this.sendInProject(actor, 'PATCH', `/assets/${assetId(this, name)}`, { title, alt });
});

When('{string} searches the files for {string}', async function (this: OpenCMSWorld, actor: string, q: string) {
  await this.sendInProject(actor, 'GET', `/assets?q=${encodeURIComponent(q)}`);
});

// "images" or "documents"
When('{string} shows only the {word} among the files', async function (this: OpenCMSWorld, actor: string, kind: string) {
  await this.sendInProject(actor, 'GET', `/assets?kind=${kind.replace(/s$/, '')}`);
});

// | filename |   newest first
Then('the files listed are:', function (this: OpenCMSWorld, table: DataTable) {
  const items = this.lastResponse().body?.items as { filename: string }[];
  assert.deepStrictEqual(items.map(a => a.filename), table.hashes().map(r => r.filename));
});

// ── Replacing ───────────────────────────────────────────────────────────────────────

When('{string} replaces the file {string} with {string}', async function (this: OpenCMSWorld, actor: string, name: string, replacement: string) {
  const { data, type } = await fileFor(replacement, 10, 10);
  const previous = publicUrl(this, name);
  const res = await this.sendInProject(actor, 'PUT', `/assets/${assetId(this, name)}/file`, undefined, {
    headers: { 'Content-Type': type, 'X-Filename': encodeURIComponent(replacement) }, raw: data,
  });
  if (res.status === 200) {
    this.vars.set(`previous public URL of ${name}`, previous);
    remember(this, name, res.body);
  }
});

// ── Files and public URLs ───────────────────────────────────────────────────────────

// Files as bytes; JSON (an error) parsed, so the common error steps can read it.
function asBody(type: string | undefined, data: Buffer): unknown {
  return type?.includes('json') ? JSON.parse(data.toString('utf8')) : data;
}

async function fetchFile(world: OpenCMSWorld, url: string, cookie?: string) {
  let req = request(app).get(url);
  if (cookie) req = req.set('Cookie', cookie);
  world.response = await req.buffer(true).parse((r, cb) => {
    const chunks: Buffer[] = [];
    r.on('data', (c: Buffer) => chunks.push(c));
    r.on('end', () => cb(null, asBody(r.headers['content-type'], Buffer.concat(chunks))));
  });
}

// Through the app, signed in ("Download" in the file's details).
When('{string} downloads {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await fetchFile(this, this.projectPath(`/assets/${assetId(this, name)}/file`), await this.cookie(actor));
});

When('{string} downloads {string} resized with {string}', async function (this: OpenCMSWorld, actor: string, name: string, query: string) {
  await fetchFile(this, `${this.projectPath(`/assets/${assetId(this, name)}/file`)}?${query}`, await this.cookie(actor));
});

// The signed URL websites get (no session or token).
When('a website loads the public URL of {string}', async function (this: OpenCMSWorld, name: string) {
  await fetchFile(this, publicUrl(this, name));
});

When('a website loads the public URL of {string} resized with {string}', async function (this: OpenCMSWorld, name: string, query: string) {
  await fetchFile(this, `${publicUrl(this, name)}?${query}`);
});

When('a website loads the public URL of {string} with a forged signature', async function (this: OpenCMSWorld, name: string) {
  const parts = publicUrl(this, name).split('/');   // /v1/assets/<id>/<version>/<signature>/<name>
  parts[5] = 'A'.repeat(32);
  await fetchFile(this, parts.join('/'));
});

When('a website loads the public URL {string} had before it was replaced', async function (this: OpenCMSWorld, name: string) {
  await fetchFile(this, String(this.vars.get(`previous public URL of ${name}`)));
});

Then('the response\'s {string} is the public URL of {string}', function (this: OpenCMSWorld, path: string, name: string) {
  const url = publicUrl(this, name);
  assert.match(url, new RegExp(`^/v1/assets/${assetId(this, name)}/\\d+/[A-Za-z0-9_-]{32}/`));
  assert.equal(valueAt(this.lastResponse().body, path), url);
});

// png, jpeg, webp or gif
Then('the file received is a {word} image of {int} by {int} pixels', async function (this: OpenCMSWorld, format: string, width: number, height: number) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, `Expected 200, got ${res.status} ${String(res.body)}`);
  const meta = await sharp(res.body as Buffer).metadata();
  assert.deepStrictEqual({ format: meta.format, width: meta.width, height: meta.height }, { format, width, height });
});

// ── Deleting ────────────────────────────────────────────────────────────────────────

When('{string} deletes the file {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await this.sendInProject(actor, 'DELETE', `/assets/${assetId(this, name)}`);
});

Given('{string} has deleted the file {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await this.must(actor, 'DELETE', this.projectPath(`/assets/${assetId(this, name)}`));
});

// ── Folders ─────────────────────────────────────────────────────────────────────────
// A folder made in a scenario is remembered by name: {var:folder Logos} is its id.

function folderId(world: OpenCMSWorld, name: string): string {
  const id = world.vars.get(`folder ${name}`);
  if (typeof id !== 'string') throw new Error(`No folder "${name}" has been made in this scenario`);
  return id;
}

async function makeFolder(world: OpenCMSWorld, actor: string, name: string, must = false) {
  const res = must
    ? await world.must(actor, 'POST', world.projectPath('/asset-folders'), { name })
    : await world.sendInProject(actor, 'POST', '/asset-folders', { name });
  if (res.status === 201) world.vars.set(`folder ${res.body.name}`, res.body.id);
  return res;
}

When('{string} makes the folder {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await makeFolder(this, actor, name);
});

Given('{string} has made the folder {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await makeFolder(this, actor, name, true);
});

async function uploadInto(world: OpenCMSWorld, actor: string, name: string, folder: string, must: boolean) {
  const { data, type } = await fileFor(name);
  const opts = { headers: { 'Content-Type': type, 'X-Filename': encodeURIComponent(name) }, raw: data };
  const path = world.projectPath(`/assets?folder=${folderId(world, folder)}`);
  const res = must ? await world.must(actor, 'POST', path, undefined, opts) : await world.send(actor, 'POST', path, undefined, opts);
  if (res.status === 201) remember(world, name, res.body);
}

When('{string} uploads {string} into the folder {string}', async function (this: OpenCMSWorld, actor: string, name: string, folder: string) {
  await uploadInto(this, actor, name, folder, false);
});

Given('{string} has uploaded {string} into the folder {string}', async function (this: OpenCMSWorld, actor: string, name: string, folder: string) {
  await uploadInto(this, actor, name, folder, true);
});

When('{string} lists the folders', async function (this: OpenCMSWorld, actor: string) {
  await this.sendInProject(actor, 'GET', '/asset-folders');
});

// | name | files |   by name
Then('the folders listed are:', function (this: OpenCMSWorld, table: DataTable) {
  const items = this.lastResponse().body?.items as { name: string; assets: number }[];
  assert.deepStrictEqual(items.map(f => ({ name: f.name, files: String(f.assets) })), table.hashes());
});

When('{string} shows the files in the folder {string}', async function (this: OpenCMSWorld, actor: string, folder: string) {
  await this.sendInProject(actor, 'GET', `/assets?folder=${folderId(this, folder)}`);
});

When('{string} shows the files in no folder', async function (this: OpenCMSWorld, actor: string) {
  await this.sendInProject(actor, 'GET', '/assets?folder=none');
});

const fileList = (world: OpenCMSWorld, names: string) => names.split(',').map(n => assetId(world, n.trim()));

When('{string} moves the files {string} to the folder {string}', async function (this: OpenCMSWorld, actor: string, names: string, folder: string) {
  await this.sendInProject(actor, 'POST', '/assets/move', { assetIds: fileList(this, names), folderId: folderId(this, folder) });
});

When('{string} moves the files {string} out of their folder', async function (this: OpenCMSWorld, actor: string, names: string) {
  await this.sendInProject(actor, 'POST', '/assets/move', { assetIds: fileList(this, names), folderId: null });
});

When('{string} renames the folder {string} to {string}', async function (this: OpenCMSWorld, actor: string, name: string, to: string) {
  const res = await this.sendInProject(actor, 'PATCH', `/asset-folders/${folderId(this, name)}`, { name: to });
  if (res.status === 200) this.vars.set(`folder ${to}`, res.body.id);
});

When('{string} deletes the folder {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await this.sendInProject(actor, 'DELETE', `/asset-folders/${folderId(this, name)}`);
});

When('{string} makes the folder {string} inside {string}', async function (this: OpenCMSWorld, actor: string, name: string, parent: string) {
  const res = await this.sendInProject(actor, 'POST', '/asset-folders', { name, parentId: folderId(this, parent) });
  if (res.status === 201) this.vars.set(`folder ${res.body.name}`, res.body.id);
});

When('{string} moves the folder {string} inside {string}', async function (this: OpenCMSWorld, actor: string, name: string, parent: string) {
  await this.sendInProject(actor, 'PATCH', `/asset-folders/${folderId(this, name)}`, { parentId: folderId(this, parent) });
});

When('{string} updates {string} with:', async function (this: OpenCMSWorld, actor: string, name: string, body: string) {
  await this.sendInProject(actor, 'PATCH', `/assets/${assetId(this, name)}`, JSON.parse(body));
});

When('{string} filters the files by tag {string}', async function (this: OpenCMSWorld, actor: string, tag: string) {
  await this.sendInProject(actor, 'GET', `/assets?tag=${encodeURIComponent(tag)}`);
});

When('{string} opens the Asset Trash', async function (this: OpenCMSWorld, actor: string) {
  await this.sendInProject(actor, 'GET', '/assets/trash');
});

When('{string} restores the file {string} from the Asset Trash', async function (this: OpenCMSWorld, actor: string, name: string) {
  await this.sendInProject(actor, 'POST', `/assets/${assetId(this, name)}/restore`);
});

When('{string} deletes the file {string} forever from the Asset Trash', async function (this: OpenCMSWorld, actor: string, name: string) {
  await this.sendInProject(actor, 'DELETE', `/assets/trash/${assetId(this, name)}`);
});

When('{string} empties the Asset Trash', async function (this: OpenCMSWorld, actor: string) {
  await this.sendInProject(actor, 'DELETE', '/assets/trash');
});
