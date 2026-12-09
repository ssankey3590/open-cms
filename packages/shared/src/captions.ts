// Captions (docs/design.md §4 "Captions"): every picture an entry holds can have one, a line
// of text printed under it in documents (a <figcaption> in HTML and Markdown, a caption
// paragraph in Word) and delivered with it to websites.
//   - an image or file field's value is the file's id, or { assetId, caption } once it has a
//     caption (the id alone again when the caption is emptied, so values from before
//     captions need no change);
//   - a diagram's value, and the attributes of images and diagrams in rich text, hold a
//     `caption` of their own, left out when empty.

export const CAPTION_MAX_LENGTH = 500;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// A caption as it's stored: on one line, without spaces around it ('' when there's none).
export function cleanCaption(v: unknown): { caption: string } | { error: string } {
  if (v === undefined || v === null) return { caption: '' };
  if (typeof v !== 'string') return { error: 'A caption is text' };
  const caption = v.replace(/\s+/g, ' ').trim();
  if (caption.length > CAPTION_MAX_LENGTH) return { error: `A caption can be at most ${CAPTION_MAX_LENGTH} characters` };
  return { caption };
}

// The caption a value carries ('' when none): an image or file field's value, a diagram's,
// or a rich text picture's attributes.
export function captionOf(v: unknown): string {
  return isObject(v) && typeof v.caption === 'string' ? v.caption : '';
}

// ── Image and file field values ──────────────────────────────────────────────────

const ASSET_ID = /^[0-9a-f]{24}$/;

export interface CaptionedAsset { assetId: string; caption: string }
export type AssetValue = string | CaptionedAsset;

// The file an image or file field's value holds (an asset id), or null.
export function assetIdOf(v: unknown): string | null {
  const id = typeof v === 'string' ? v : isObject(v) ? v.assetId : undefined;
  return typeof id === 'string' && ASSET_ID.test(id) ? id : null;
}

// A file field's value: the id alone when there's no caption.
export function assetValue(assetId: string, caption = ''): AssetValue {
  return caption ? { assetId, caption } : assetId;
}

// A file field's value rebuilt: its id, with its caption cleaned (anything else is dropped).
export function cleanAssetValue(v: unknown): { value: AssetValue } | { error: string } {
  const id = assetIdOf(v);
  if (!id) return { error: 'Choose a file' };
  const r = cleanCaption(isObject(v) ? v.caption : undefined);
  return 'error' in r ? r : { value: assetValue(id, r.caption) };
}
