// Assets: files uploaded to a project (images, PDFs, Office documents …), kept in the
// file store and linked to from `asset` fields. Shared so the upload form, the asset
// field and the server agree on what is allowed.

export type AssetKind = 'image' | 'document';

// What can be uploaded, by media type. No SVG or HTML: both can carry scripts.
export const ASSET_TYPES: Record<string, { ext: string; kind: AssetKind; label: string }> = {
  'image/png': { ext: 'png', kind: 'image', label: 'PNG image' },
  'image/jpeg': { ext: 'jpg', kind: 'image', label: 'JPEG image' },
  'image/webp': { ext: 'webp', kind: 'image', label: 'WebP image' },
  'image/gif': { ext: 'gif', kind: 'image', label: 'GIF image' },
  'application/pdf': { ext: 'pdf', kind: 'document', label: 'PDF' },
  'text/plain': { ext: 'txt', kind: 'document', label: 'Text file' },
  'text/csv': { ext: 'csv', kind: 'document', label: 'CSV file' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { ext: 'docx', kind: 'document', label: 'Word document' },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { ext: 'xlsx', kind: 'document', label: 'Excel workbook' },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': { ext: 'pptx', kind: 'document', label: 'PowerPoint presentation' },
};

export const ASSET_LIMITS = {
  maxBytes: 25 * 1024 * 1024,
  maxPixels: 50_000_000,       // decoded size of an uploaded image (decompression bombs)
  maxDimension: 4000,          // largest width / height a transform can ask for
  maxVariants: 40,             // differently transformed copies kept per image
} as const;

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

// ── Image transforms (?w=400&h=300&fit=cover&format=webp&q=80) ──────────────────

export const FITS = ['cover', 'contain', 'inside'] as const;
export const TRANSFORM_FORMATS = ['webp', 'jpeg', 'png'] as const;

export interface ImageTransform {
  w?: number;
  h?: number;
  fit?: (typeof FITS)[number];
  format?: (typeof TRANSFORM_FORMATS)[number];
  q?: number;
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
    if (!(TRANSFORM_FORMATS as readonly unknown[]).includes(query.format)) return { error: `format must be one of ${TRANSFORM_FORMATS.join(', ')}` };
    out.format = query.format as ImageTransform['format'];
  }
  return { transform: out };
}

// A stable name for a transform, to cache its result.
export const transformKey = (t: ImageTransform) =>
  [t.w && `w${t.w}`, t.h && `h${t.h}`, t.fit, t.format, t.q && `q${t.q}`].filter(Boolean).join('_');