// Assets (Phase 5 + Release 12 DAM upgrades): checking uploads, storing them,
// focal-point image transforms with a cache, and the signed URLs websites use to show them.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { expandDiagrams } from './diagrams';
import { ObjectId } from 'mongodb';
import sharp from 'sharp';
import {
  ASSET_LIMITS,
  ASSET_TYPES,
  ENTRY_ID_PATTERN,
  BLOCK_KEY,
  assetIdOf,
  captionOf,
  collectAssets,
  computeFocalCrop,
  richTextEmbeddedEntries,
  transformKey,
  type AssetKind,
  type FieldDef,
  type ImageTransform,
} from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import type { AssetDoc } from '../db/schema';
import { HttpError, badRequest } from '../http/errors';
import { notTrashed, type ContentTypeContext } from './entries';
import { getStore } from './storage';

const SHARP_FORMATS: Record<string, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
};

function matchesImageFormat(meta: sharp.Metadata, expectedType: string): boolean {
  if (expectedType === 'image/avif') {
    const fmt = String(meta.format ?? '');
    return fmt === 'avif' || (fmt === 'heif' && meta.compression === 'av1');
  }
  return SHARP_FORMATS[meta.format ?? ''] === expectedType;
}

// Checks magic bytes for video/audio uploads so spoofed Content-Types are refused.
function checkMediaSignature(data: Buffer, type: string, label: string) {
  if (type === 'video/mp4') {
    // ISO Base Media File Format: size (4 bytes) + 'ftyp' (4 bytes) + major brand (4 bytes).
    if (data.length < 12 || data.subarray(4, 8).toString('ascii') !== 'ftyp') {
      throw badRequest(`The file isn’t a valid ${label}`);
    }
    const brand = data.subarray(8, 12).toString('ascii');
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1') {
      throw badRequest(`The file isn’t a valid ${label}`);
    }
    return;
  }
  if (type === 'video/webm') {
    // EBML header: 1A 45 DF A3
    if (data.length < 4 || data[0] !== 0x1a || data[1] !== 0x45 || data[2] !== 0xdf || data[3] !== 0xa3) {
      throw badRequest(`The file isn’t a valid ${label}`);
    }
    return;
  }
  if (type === 'audio/mpeg') {
    // ID3v2 header ("ID3") or MPEG audio frame sync (11 set bits: 0xFF followed by 0xE0 mask).
    const isId3 = data.length >= 3 && data.subarray(0, 3).toString('ascii') === 'ID3';
    const isFrameSync = data.length >= 2 && data[0] === 0xff && (data[1]! & 0xe0) === 0xe0;
    if (!isId3 && !isFrameSync) throw badRequest(`The file isn’t a valid ${label}`);
    return;
  }
  if (type === 'audio/ogg') {
    if (data.length < 4 || data.subarray(0, 4).toString('ascii') !== 'OggS') {
      throw badRequest(`The file isn’t a valid ${label}`);
    }
    return;
  }
  if (type === 'audio/wav') {
    if (data.length < 12 || data.subarray(0, 4).toString('ascii') !== 'RIFF' || data.subarray(8, 12).toString('ascii') !== 'WAVE') {
      throw badRequest(`The file isn’t a valid ${label}`);
    }
  }
}

// Checks that `data` really is what `type` says (the browser's word isn't enough), and
// reads an image's size. Throws 400 otherwise.
export async function inspectUpload(data: Buffer, type: string): Promise<{ width?: number; height?: number }> {
  const info = ASSET_TYPES[type]!;
  if (data.length === 0) throw badRequest('The file is empty');
  if (info.kind === 'image') {
    let meta: sharp.Metadata;
    try {
      meta = await sharp(data, { limitInputPixels: ASSET_LIMITS.maxPixels }).metadata();
    } catch {
      throw badRequest(`The file isn't a valid ${info.label}, or its image is too large`);
    }
    if (!matchesImageFormat(meta, type)) throw badRequest(`The file isn't a ${info.label}`);
    if ((meta.width ?? 0) * (meta.height ?? 0) > ASSET_LIMITS.maxPixels) throw badRequest('The image has too many pixels');
    // The header can be fine while the image data is broken: decode it all (to a small
    // thumbnail, which is cheap), so a broken image is refused now rather than failing later.
    try {
      await sharp(data, { limitInputPixels: ASSET_LIMITS.maxPixels, animated: false }).resize(32, 32, { fit: 'inside' }).toBuffer();
    } catch {
      throw badRequest(`The ${info.label} is damaged and can't be read`);
    }
    return { width: meta.width, height: meta.height };
  }
  if (info.kind === 'video' || info.kind === 'audio') {
    checkMediaSignature(data, type, info.label);
    return {};
  }
  const head = data.subarray(0, 8).toString('latin1');
  if (type === 'application/pdf' && !head.startsWith('%PDF-')) throw badRequest('The file isn’t a valid PDF');
  if (info.ext.endsWith('x') && !head.startsWith('PK\x03\x04')) throw badRequest(`The file isn’t a valid ${info.label}`);
  if (type.startsWith('text/')) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(data);
    } catch {
      throw badRequest('Text files must be UTF-8');
    }
    if (data.includes(0)) throw badRequest('The file isn’t a text file');
  }
  return {};
}

const base = (a: Pick<AssetDoc, '_id' | 'projectId' | 'version'>) =>
  `projects/${a.projectId.toHexString()}/assets/${a._id.toHexString()}/v${a.version}`;
export const originalKey = (a: Pick<AssetDoc, '_id' | 'projectId' | 'version'>) => `${base(a)}/original`;

export async function deleteAssetFiles(a: AssetDoc) {
  const store = getStore();
  await Promise.all([originalKey(a), ...a.variants.map(v => `${base(a)}/${v}`)].map(k => store.delete(k).catch(() => undefined)));
}

export async function deleteAssetVariants(a: AssetDoc) {
  if (a.variants.length === 0) return;
  const store = getStore();
  await Promise.all(a.variants.map(v => store.delete(`${base(a)}/${v}`).catch(() => undefined)));
}

// The bytes to send for `a` with `t` applied (the original when `t` is empty or the
// asset isn't an image). Transforms are cached per asset version, up to maxVariants.
export async function assetFile(repos: ProjectRepos, a: AssetDoc, t: ImageTransform): Promise<{ data: Buffer; contentType: string }> {
  const store = getStore();
  const isFocalCover = t.fit === 'cover' && !!t.w && !!t.h;
  const effectiveFp = isFocalCover ? (t.fp ?? a.focalPoint) : undefined;
  const effectiveTransform: ImageTransform = effectiveFp ? { ...t, fp: effectiveFp } : t;
  const key = transformKey(effectiveTransform);
  if (!key || a.kind !== 'image') return { data: await store.get(originalKey(a)), contentType: a.contentType };

  const format = t.format ?? (a.contentType === 'image/gif' ? 'png' : (Object.keys(SHARP_FORMATS).find(f => SHARP_FORMATS[f] === a.contentType) as 'png' | 'jpeg' | 'webp' | 'avif'));
  const contentType = SHARP_FORMATS[format]!;
  if (a.variants.includes(key)) return { data: await store.get(`${base(a)}/${key}`), contentType };
  if (a.variants.length >= ASSET_LIMITS.maxVariants) throw new HttpError(400, 'This image already has the most sizes allowed; use one of the sizes in use');

  let data: Buffer;
  try {
    const orig = await store.get(originalKey(a));
    if (effectiveFp && t.w && t.h) {
      // Orient first so crop coordinates match the displayed pixels.
      const oriented = await sharp(orig, { limitInputPixels: ASSET_LIMITS.maxPixels, animated: false })
        .rotate()
        .toBuffer({ resolveWithObject: true });
      const crop = computeFocalCrop(oriented.info.width, oriented.info.height, t.w, t.h, effectiveFp);
      data = await sharp(oriented.data, { limitInputPixels: ASSET_LIMITS.maxPixels })
        .extract(crop)
        .resize({ width: t.w, height: t.h, fit: 'cover', withoutEnlargement: true })
        .toFormat(format, t.q ? { quality: t.q } : {})
        .toBuffer();
    } else {
      data = await sharp(orig, { limitInputPixels: ASSET_LIMITS.maxPixels, animated: false })
        .rotate()   // apply the camera's orientation, then drop the metadata (with the GPS position, if any)
        .resize({ width: t.w, height: t.h, fit: t.fit ?? 'inside', withoutEnlargement: true })
        .toFormat(format, t.q ? { quality: t.q } : {})
        .toBuffer();
    }
  } catch (err) {
    console.error(`[assets] can't transform ${a._id.toHexString()}:`, err);
    throw new HttpError(422, 'This image can’t be resized; try uploading it again');
  }
  await store.put(`${base(a)}/${key}`, data, contentType);
  await repos.assets.updateOne({ _id: a._id, version: a.version }, { $addToSet: { variants: key } });
  return { data, contentType };
}

// Headers for serving asset bytes. Nothing uploaded may run as a page of this origin:
// no sniffing, a sandboxing CSP, and documents only as downloads.
export function fileHeaders(a: AssetDoc, contentType: string, data: Buffer, publicCache: boolean) {
  const safe = a.filename.replace(/[^\x20-\x7e]|"/g, '_');
  const inline = a.kind === 'image' || a.kind === 'video' || a.kind === 'audio';
  return {
    'Content-Type': contentType,
    'Content-Length': String(data.length),
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(a.filename)}`,
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    // Public URLs carry the version, so their content never changes.
    'Cache-Control': publicCache ? 'public, max-age=31536000, immutable' : 'private, max-age=300',
  };
}

// The image assets among `ids`, as embeddable data: URIs, at most `maxWidth` wide, in a
// format Word and Chromium both read (JPEG stays JPEG, everything else becomes PNG).
// For PDF and Word rendering, where nothing can be fetched.
export async function imagesForDocument(repos: ProjectRepos, ids: string[], maxWidth = 1600) {
  const byId = await assetsByIds(repos, ids);
  const out: Record<string, { src: string; width: number; height: number; alt: string }> = {};
  for (const [id, a] of byId) {
    if (a.kind !== 'image') continue;
    const { data, contentType } = await assetFile(repos, a, { w: Math.min(maxWidth, a.width ?? maxWidth), format: a.contentType === 'image/jpeg' ? 'jpeg' : 'png' });
    const meta = await sharp(data).metadata();
    out[id] = { src: `data:${contentType};base64,${data.toString('base64')}`, width: meta.width ?? 1, height: meta.height ?? 1, alt: a.alt || a.title };
  }
  return out;
}

// ── Signed public URLs ───────────────────────────────────────────────────────

// ASSET_URL_SECRET if set; otherwise derived from the JWT secret, so nothing extra is
// needed to run.
function urlSecret(): string {
  const explicit = process.env.ASSET_URL_SECRET;
  if (explicit) return explicit;
  const jwt = process.env.JWT_SECRET;
  if (!jwt) throw new Error('JWT_SECRET is not set');
  return createHmac('sha256', jwt).update('opencms-asset-urls').digest('hex');
}

// Signs what a public URL names (also diagram URLs, services/diagrams.ts).
export const urlSignature = (data: string) => createHmac('sha256', urlSecret()).update(data).digest('base64url').slice(0, 32);

const signature = (id: string, version: number) => urlSignature(`${id}.${version}`);

// A URL anyone can load (an <img src> on a website). It names the version, so replacing
// or deleting the file ends it.
export function publicAssetUrl(a: Pick<AssetDoc, '_id' | 'version' | 'filename'>): string {
  const id = a._id.toHexString();
  const name = encodeURIComponent(a.filename.replace(/[/\\]/g, '_'));
  return `/v1/assets/${id}/${a.version}/${signature(id, a.version)}/${name}`;
}

export function validSignature(id: string, version: number, sig: string): boolean {
  const expected = Buffer.from(signature(id, version));
  const given = Buffer.from(sig);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// ── DTOs ─────────────────────────────────────────────────────────────────────

export function assetDto(a: AssetDoc) {
  const id = a._id.toHexString();
  return {
    id, filename: a.filename, title: a.title, alt: a.alt, contentType: a.contentType, kind: a.kind, size: a.size,
    ...(a.width && { width: a.width, height: a.height }),
    focalPoint: a.focalPoint ?? null,
    tags: a.tags ?? [],
    copyright: a.copyright ?? '',
    credit: a.credit ?? '',
    version: a.version,
    folderId: a.folderId?.toHexString() ?? null,
    fileUrl: `/api/projects/${a.projectId.toHexString()}/assets/${id}/file`,
    publicUrl: publicAssetUrl(a),
    createdAt: a.createdAt, updatedAt: a.updatedAt,
  };
}

// How an asset appears in the Delivery API: everything a website needs to show it.
export function deliveryAsset(a: AssetDoc) {
  return {
    id: a._id.toHexString(), filename: a.filename, title: a.title, alt: a.alt, contentType: a.contentType, kind: a.kind, size: a.size,
    ...(a.width && { width: a.width, height: a.height }),
    ...(a.focalPoint && { focalPoint: a.focalPoint }),
    ...(a.tags?.length && { tags: a.tags }),
    ...(a.copyright && { copyright: a.copyright }),
    ...(a.credit && { credit: a.credit }),
    url: publicAssetUrl(a),
  };
}

// ── Assets in entries ────────────────────────────────────────────────────────

const KIND_PROMPT: Record<AssetKind, string> = {
  image: 'Choose an image',
  video: 'Choose a video',
  audio: 'Choose an audio file',
  document: 'Choose a document',
};

// Each asset must be one of this project's live assets, and match the field's kind when set.
// Returns the ids, for the entry's assetIds.
export async function checkAssets(repos: ProjectRepos, ctx: ContentTypeContext, fields: Record<string, unknown>): Promise<ObjectId[]> {
  const used = collectAssets(ctx.resolved, fields);
  if (used.length === 0) return [];
  const ids = [...new Set(used.map(u => u.id))].map(id => new ObjectId(id));
  const found = await repos.assets.find({ _id: { $in: ids }, ...notTrashed }, { projection: { kind: 1 } }).toArray();
  const kinds = new Map(found.map(a => [a._id.toHexString(), a.kind]));
  const errors: Record<string, string> = {};
  for (const u of used) {
    const kind = kinds.get(u.id);
    if (!kind) errors[u.path] = 'That file no longer exists';
    else if (u.kind && kind !== u.kind) errors[u.path] = KIND_PROMPT[u.kind];
    else if (u.imagesOnly && kind !== 'image') errors[u.path] = 'Choose an image';
  }
  if (Object.keys(errors).length) throw badRequest('Some fields are invalid', { code: 'invalid_entry', errors });
  return found.map(a => a._id);
}

// Every asset `fields` and its translations use (already checked), for the entry's assetIds.
export function assetIdsOf(ctx: ContentTypeContext, fields: Record<string, unknown>, translations: Record<string, Record<string, unknown>> = {}): ObjectId[] {
  const ids = [fields, ...Object.values(translations)].flatMap(f => collectAssets(ctx.resolved, f).map(u => u.id));
  return [...new Set(ids)].map(id => new ObjectId(id));
}

export async function assetsByIds(repos: ProjectRepos, ids: string[]): Promise<Map<string, AssetDoc>> {
  const valid = [...new Set(ids)].filter(id => ENTRY_ID_PATTERN.test(id)).map(id => new ObjectId(id));
  if (valid.length === 0) return new Map();
  const docs = await repos.assets.find({ _id: { $in: valid }, ...notTrashed }).toArray();
  return new Map(docs.map(a => [a._id.toHexString(), a]));
}

// For the Delivery API: replaces asset ids in `fields` (in place; response copies) with
// the assets themselves; a missing asset becomes null, or is left out of a list.
export async function expandAssets(repos: ProjectRepos, schema: FieldDef[], fieldsList: Record<string, unknown>[]) {
  expandDiagrams(repos.projectId, schema, fieldsList);   // diagrams' pictures get signed URLs too
  const ids = fieldsList.flatMap(f => collectAssets(schema, f).map(u => u.id));

  // Collect embeddedEntry ids across rich text fields so delivery responses carry live title & contentTypeUid.
  const embedIds = new Set<string>();
  const collectEmbeds = (defs: FieldDef[], values: Record<string, unknown>) => {
    for (const f of defs) {
      const v = values[f.uid];
      if (f.type === 'rich_text') richTextEmbeddedEntries(v).forEach(e => embedIds.add(e.entryId));
      else if (f.type === 'group') {
        for (const item of f.multiple ? (Array.isArray(v) ? v : []) : [v]) if (item && typeof item === 'object') collectEmbeds(f.fields, item as Record<string, unknown>);
      } else if (f.type === 'blocks' && Array.isArray(v)) {
        for (const item of v) {
          const def = item && typeof item === 'object' ? f.blocks.find(b => b.uid === (item as Record<string, unknown>)[BLOCK_KEY]) : undefined;
          if (def) collectEmbeds(def.fields, item as Record<string, unknown>);
        }
      }
    }
  };
  for (const fields of fieldsList) collectEmbeds(schema, fields);

  if (ids.length === 0 && embedIds.size === 0) return;
  const [byId, embedDocs] = await Promise.all([
    ids.length ? assetsByIds(repos, ids) : Promise.resolve(new Map<string, AssetDoc>()),
    embedIds.size
      ? repos.entries.find(
          { _id: { $in: [...embedIds].map(id => new ObjectId(id)) }, deletedAt: { $exists: false } },
          { projection: { title: 1, contentTypeUid: 1 } },
        ).toArray()
      : Promise.resolve([]),
  ]);
  const embedsById = new Map(embedDocs.map(d => [d._id.toHexString(), d]));

  // Images in rich text keep their node, with the URL and size added; embeddedEntry nodes get live title & contentTypeUid.
  const richImages = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const n = node as { type?: string; attrs?: Record<string, unknown>; content?: unknown[] };
    if (n.type === 'image' && n.attrs && typeof n.attrs.assetId === 'string') {
      const a = byId.get(n.attrs.assetId);
      if (a) Object.assign(n.attrs, { url: publicAssetUrl(a), ...(a.width && { width: a.width, height: a.height }), alt: n.attrs.alt || a.alt });
    } else if (n.type === 'embeddedEntry' && n.attrs && typeof n.attrs.entryId === 'string') {
      const e = embedsById.get(n.attrs.entryId);
      if (e) Object.assign(n.attrs, { title: e.title, contentTypeUid: e.contentTypeUid });
    }
    n.content?.forEach(richImages);
  };
  const replace = (defs: FieldDef[], values: Record<string, unknown>) => {
    for (const f of defs) {
      const v = values[f.uid];
      if (f.type === 'rich_text') richImages(v);
      if (f.type === 'asset') {
        // The file, with the caption the entry gives it.
        const one = (x: unknown) => {
          const a = byId.get(assetIdOf(x) ?? '');
          return a ? { ...deliveryAsset(a), caption: captionOf(x) } : null;
        };
        values[f.uid] = f.multiple ? (Array.isArray(v) ? v.map(one).filter(Boolean) : []) : one(v);
      } else if (f.type === 'group') {
        for (const item of f.multiple ? (Array.isArray(v) ? v : []) : [v]) if (item && typeof item === 'object') replace(f.fields, item as Record<string, unknown>);
      } else if (f.type === 'blocks' && Array.isArray(v)) {
        for (const item of v) {
          const def = item && typeof item === 'object' ? f.blocks.find(b => b.uid === (item as Record<string, unknown>)[BLOCK_KEY]) : undefined;
          if (def) replace(def.fields, item as Record<string, unknown>);
        }
      }
    }
  };
  for (const fields of fieldsList) replace(schema, fields);
}
