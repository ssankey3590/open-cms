// Assets: files uploaded to a project (images, video, audio, PDFs, Office documents …),
// kept in the file store and linked to from `asset` fields. Shared so the upload form,
// the asset field and the server agree on what is allowed.

export const ASSET_KINDS = ['image', 'video', 'audio', 'document'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

// What can be uploaded, by media type. No SVG or HTML: both can carry scripts.
export const ASSET_TYPES: Record<string, { ext: string; kind: AssetKind; label: string }> = {
  'image/png': { ext: 'png', kind: 'image', label: 'PNG image' },
  'image/jpeg': { ext: 'jpg', kind: 'image', label: 'JPEG image' },
  'image/webp': { ext: 'webp', kind: 'image', label: 'WebP image' },
  'image/gif': { ext: 'gif', kind: 'image', label: 'GIF image' },
  'image/avif': { ext: 'avif', kind: 'image', label: 'AVIF image' },
  'video/mp4': { ext: 'mp4', kind: 'video', label: 'MP4 video' },
  'video/webm': { ext: 'webm', kind: 'video', label: 'WebM video' },
  'audio/mpeg': { ext: 'mp3', kind: 'audio', label: 'MP3 audio' },
  'audio/ogg': { ext: 'ogg', kind: 'audio', label: 'OGG audio' },
  'audio/wav': { ext: 'wav', kind: 'audio', label: 'WAV audio' },
  'application/pdf': { ext: 'pdf', kind: 'document', label: 'PDF' },
  'text/plain': { ext: 'txt', kind: 'document', label: 'Text file' },
  'text/csv': { ext: 'csv', kind: 'document', label: 'CSV file' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { ext: 'docx', kind: 'document', label: 'Word document' },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { ext: 'xlsx', kind: 'document', label: 'Excel workbook' },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': { ext: 'pptx', kind: 'document', label: 'PowerPoint presentation' },
};

export const ASSET_EXTENSIONS: readonly string[] = Object.values(ASSET_TYPES).map(t => t.ext);

export function assetKind(contentType: string): AssetKind | null {
  const type = contentType.split(';')[0]!.trim().toLowerCase();
  return ASSET_TYPES[type]?.kind ?? null;
}

export const ASSET_LIMITS = {
  maxBytes: 25 * 1024 * 1024,
  maxPixels: 50_000_000,       // decoded size of an uploaded image (decompression bombs)
  maxDimension: 4000,          // largest width / height a transform can ask for
  maxVariants: 40,             // differently transformed copies kept per image
} as const;

export const MAX_ASSET_TAGS = 20;
export const MAX_ASSET_TAG_LENGTH = 50;
export const MAX_ASSET_COPYRIGHT_LENGTH = 300;
export const MAX_ASSET_CREDIT_LENGTH = 300;

// Normalized 0..1 coordinates marking the subject of an image for `fit=cover` cropping.
export interface FocalPoint {
  x: number;
  y: number;
}

export function focalPointProblem(fp: unknown): string | null {
  if (!fp || typeof fp !== 'object' || Array.isArray(fp)) return 'Focal point must be an object with x and y coordinates';
  const { x, y } = fp as Record<string, unknown>;
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
    return 'Focal point x and y must be numbers between 0 and 1';
  }
  if (x < 0 || x > 1 || y < 0 || y > 1) return 'Focal point x and y must be between 0 and 1';
  return null;
}

export function assetTagProblem(tags: unknown): string | null {
  if (!Array.isArray(tags)) return 'Tags must be a list of strings';
  if (tags.length > MAX_ASSET_TAGS) return `An asset can have at most ${MAX_ASSET_TAGS} tags`;
  for (const tag of tags) {
    if (typeof tag !== 'string') return 'Each tag must be a string';
    const trimmed = tag.trim();
    if (!trimmed) return 'Tags can’t be empty';
    if (trimmed.length > MAX_ASSET_TAG_LENGTH) return `Tags are at most ${MAX_ASSET_TAG_LENGTH} characters`;
    // eslint-disable-next-line no-control-regex -- control characters are what this refuses
    if (/[\u0000-\u001f\u007f]/.test(trimmed)) return 'Tags can’t contain control characters';
  }
  return null;
}

// Trims, lowercases, and deduplicates tags in order.
export function normalizeAssetTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const t = raw.trim().normalize('NFC').toLowerCase();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

// Computes the pixel crop rectangle on `(srcW, srcH)` matching `(targetW, targetH)`'s aspect
// ratio, centered on normalized focal point `fp` and clamped to image bounds.
export function computeFocalCrop(
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number,
  fp: FocalPoint,
): { left: number; top: number; width: number; height: number } {
  const srcRatio = srcW / srcH;
  const targetRatio = targetW / targetH;
  let cropW = srcW;
  let cropH = srcH;
  if (srcRatio > targetRatio) {
    cropW = Math.max(1, Math.min(srcW, Math.round(srcH * targetRatio)));
  } else if (srcRatio < targetRatio) {
    cropH = Math.max(1, Math.min(srcH, Math.round(srcW / targetRatio)));
  }
  const cx = fp.x * srcW;
  const cy = fp.y * srcH;
  const left = Math.max(0, Math.min(srcW - cropW, Math.round(cx - cropW / 2)));
  const top = Math.max(0, Math.min(srcH - cropH, Math.round(cy - cropH / 2)));
  return { left, top, width: cropW, height: cropH };
}

// Browsers sometimes send a generic type; the file name's extension decides then.
export function assetTypeFor(declared: string, filename: string): string | null {
  const type = declared.split(';')[0]!.trim().toLowerCase();
  if (ASSET_TYPES[type]) return type;
  const ext = filename.toLowerCase().split('.').pop();
  const byExt = Object.entries(ASSET_TYPES).find(([, t]) => t.ext === ext || (ext === 'jpeg' && t.ext === 'jpg'));
  return byExt ? byExt[0] : null;
}

export const acceptedAssetTypes = (kind?: AssetKind) =>
  Object.entries(ASSET_TYPES).filter(([, t]) => !kind || t.kind === kind).map(([type, t]) => `${type},.${t.ext}`).join(',');

// ── Image transforms (?w=400&h=300&fit=cover&format=webp&q=80&fp=0.5,0.5) ───────

export const FITS = ['cover', 'contain', 'inside'] as const;
export const ASSET_TRANSFORM_FORMATS = ['webp', 'jpeg', 'png', 'avif'] as const;
export const TRANSFORM_FORMATS = ASSET_TRANSFORM_FORMATS;

export interface ImageTransform {
  w?: number;
  h?: number;
  fit?: (typeof FITS)[number];
  format?: (typeof ASSET_TRANSFORM_FORMATS)[number];
  q?: number;
  fp?: FocalPoint;
}

// The transform a query asks for, or an error. An empty object means the original.
export function parseTransform(query: Record<string, unknown>): { transform: ImageTransform } | { error: string } {
  const out: ImageTransform = {};
  const int = (key: 'w' | 'h' | 'q', max: number) => {
    const raw = query[key];
    if (raw === undefined) return true;
    const n = Number(raw);
    if (typeof raw !== 'string' || !/^\d+$/.test(raw) || n < 1 || n > max) return false;
    out[key] = n;
    return true;
  };
  if (!int('w', ASSET_LIMITS.maxDimension) || !int('h', ASSET_LIMITS.maxDimension)) {
    return { error: `Width and height must be whole numbers from 1 to ${ASSET_LIMITS.maxDimension}` };
  }
  if (!int('q', 100)) return { error: 'Quality must be a whole number from 1 to 100' };
  if (query.fit !== undefined) {
    if (!(FITS as readonly unknown[]).includes(query.fit)) return { error: `fit must be one of ${FITS.join(', ')}` };
    out.fit = query.fit as ImageTransform['fit'];
  }
  if (query.format !== undefined) {
    if (!(ASSET_TRANSFORM_FORMATS as readonly unknown[]).includes(query.format)) return { error: `format must be one of ${ASSET_TRANSFORM_FORMATS.join(', ')}` };
    out.format = query.format as ImageTransform['format'];
  }
  if (query.fp !== undefined) {
    if (typeof query.fp !== 'string') return { error: 'fp must be "x,y" with numbers between 0 and 1' };
    const m = /^(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)$/.exec(query.fp.trim());
    if (!m) return { error: 'fp must be "x,y" with numbers between 0 and 1' };
    const fp = { x: Number(m[1]), y: Number(m[2]) };
    const problem = focalPointProblem(fp);
    if (problem) return { error: problem };
    out.fp = fp;
  }
  return { transform: out };
}

// A stable name for a transform, to cache its result.
export const transformKey = (t: ImageTransform) => [
  t.w && `w${t.w}`,
  t.h && `h${t.h}`,
  t.fit,
  t.format,
  t.q && `q${t.q}`,
  t.fp && `fp${Math.round(t.fp.x * 1000)}-${Math.round(t.fp.y * 1000)}`,
].filter(Boolean).join('_');
