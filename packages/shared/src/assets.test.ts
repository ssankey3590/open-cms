import { describe, expect, it } from 'vitest';
import {
  ASSET_KINDS,
  ASSET_TRANSFORM_FORMATS,
  MAX_ASSET_TAGS,
  MAX_ASSET_TAG_LENGTH,
  assetKind,
  assetTagProblem,
  assetTypeFor,
  computeFocalCrop,
  focalPointProblem,
  normalizeAssetTags,
  parseTransform,
  transformKey,
} from './assets';
import { buildEntryValidator, collectAssets, entryErrors } from './entries';
import type { FieldDef } from './fields';

describe('assetTypeFor', () => {
  it('accepts allowed types, falling back to the extension for generic ones', () => {
    expect(assetTypeFor('image/png', 'a.png')).toBe('image/png');
    expect(assetTypeFor('application/octet-stream', 'Report.PDF')).toBe('application/pdf');
    expect(assetTypeFor('', 'photo.jpeg')).toBe('image/jpeg');
  });

  it('refuses types that can carry scripts', () => {
    expect(assetTypeFor('image/svg+xml', 'logo.svg')).toBeNull();
    expect(assetTypeFor('text/html', 'page.html')).toBeNull();
    expect(assetTypeFor('application/octet-stream', 'run.exe')).toBeNull();
  });
});

describe('parseTransform', () => {
  it('reads sizes, fit, format and quality', () => {
    expect(parseTransform({ w: '400', h: '300', fit: 'cover', format: 'webp', q: '80' })).toEqual({ transform: { w: 400, h: 300, fit: 'cover', format: 'webp', q: 80 } });
    expect(parseTransform({})).toEqual({ transform: {} });
  });

  it('refuses anything else', () => {
    for (const q of [{ w: '0' }, { w: '4001' }, { w: '1e3' }, { w: ['1', '2'] }, { q: '101' }, { fit: 'fill' }, { format: 'svg' }]) {
      expect(parseTransform(q), JSON.stringify(q)).toHaveProperty('error');
    }
  });

  it('names a transform stably, for the cache', () => {
    expect(transformKey({ format: 'webp', w: 400 })).toBe('w400_webp');
  });
});

describe('asset fields', () => {
  const schema: FieldDef[] = [
    { uid: 'photo', displayName: 'Photo', type: 'asset', options: { kind: 'image' } },
    { uid: 'files', displayName: 'Files', type: 'asset', multiple: true },
  ];
  const A = 'a'.repeat(24);

  it('hold asset ids', () => {
    const r = buildEntryValidator(schema).safeParse({ photo: 'x', files: [A] });
    expect(r.success ? {} : entryErrors(r.error)).toEqual({ photo: 'Choose a file' });
  });

  it('are collected with whether they take images only', () => {
    expect(collectAssets(schema, { photo: A, files: [A, 'junk'] })).toEqual([
      { path: 'photo', id: A, imagesOnly: true, kind: 'image' },
      { path: 'files.0', id: A, imagesOnly: false, kind: undefined },
    ]);
  });
});

describe('DAM upgrades: kinds, AVIF/video/audio, focal points, tags', () => {
  it('supports image, video, audio, and document kinds and AVIF transform format', () => {
    expect(ASSET_KINDS).toEqual(['image', 'video', 'audio', 'document']);
    expect(ASSET_TRANSFORM_FORMATS).toEqual(['webp', 'jpeg', 'png', 'avif']);
    expect(assetTypeFor('image/avif', 'hero.avif')).toBe('image/avif');
    expect(assetTypeFor('video/mp4', 'clip.mp4')).toBe('video/mp4');
    expect(assetTypeFor('video/webm', 'clip.webm')).toBe('video/webm');
    expect(assetTypeFor('audio/mpeg', 'podcast.mp3')).toBe('audio/mpeg');
    expect(assetTypeFor('audio/ogg', 'note.ogg')).toBe('audio/ogg');
    expect(assetTypeFor('audio/wav', 'sound.wav')).toBe('audio/wav');
    expect(assetKind('image/avif')).toBe('image');
    expect(assetKind('video/mp4')).toBe('video');
    expect(assetKind('audio/mpeg')).toBe('audio');
    expect(assetKind('application/pdf')).toBe('document');
    expect(assetKind('image/svg+xml')).toBeNull();
  });

  it('validates focal points and computes clamped cover crops', () => {
    expect(focalPointProblem({ x: 0.5, y: 0.5 })).toBeNull();
    expect(focalPointProblem({ x: 0, y: 1 })).toBeNull();
    expect(focalPointProblem({ x: -0.1, y: 0.5 })).toMatch(/0 and 1/);
    expect(focalPointProblem({ x: 0.5, y: 1.2 })).toMatch(/0 and 1/);
    expect(focalPointProblem({ x: Number.NaN, y: 0.5 })).toMatch(/0 and 1/);
    expect(focalPointProblem('bad')).toMatch(/focal point/i);

    // Wide 400x200 image cropped to 100x100 square: cropW = 200, cropH = 200.
    expect(computeFocalCrop(400, 200, 100, 100, { x: 0, y: 0.5 })).toEqual({ left: 0, top: 0, width: 200, height: 200 });
    expect(computeFocalCrop(400, 200, 100, 100, { x: 1, y: 0.5 })).toEqual({ left: 200, top: 0, width: 200, height: 200 });
    expect(computeFocalCrop(400, 200, 100, 100, { x: 0.5, y: 0.5 })).toEqual({ left: 100, top: 0, width: 200, height: 200 });
    // Tall 200x400 image cropped to 100x100 square: cropW = 200, cropH = 200.
    expect(computeFocalCrop(200, 400, 100, 100, { x: 0.5, y: 0.9 })).toEqual({ left: 0, top: 200, width: 200, height: 200 });
  });

  it('parses fp and avif in image transforms and includes fp in transformKey', () => {
    expect(parseTransform({ w: '200', h: '200', fit: 'cover', format: 'avif', fp: '0.25,0.75' })).toEqual({
      transform: { w: 200, h: 200, fit: 'cover', format: 'avif', fp: { x: 0.25, y: 0.75 } },
    });
    expect(parseTransform({ fp: '1.5,0.5' })).toHaveProperty('error');
    expect(parseTransform({ fp: 'bad' })).toHaveProperty('error');
    expect(transformKey({ w: 200, h: 200, fit: 'cover', fp: { x: 0.25, y: 0.75 } })).toBe('w200_h200_cover_fp250-750');
  });

  it('validates and normalizes asset tags', () => {
    expect(assetTagProblem(['hero', 'Summer 2026'])).toBeNull();
    expect(normalizeAssetTags([' Hero ', 'hero', 'Summer 2026'])).toEqual(['hero', 'summer 2026']);
    expect(assetTagProblem(Array.from({ length: MAX_ASSET_TAGS + 1 }, (_, i) => `t${i}`))).toMatch(/at most/i);
    expect(assetTagProblem(['x'.repeat(MAX_ASSET_TAG_LENGTH + 1)])).toMatch(/at most/i);
    expect(assetTagProblem(['   '])).toMatch(/empty/i);
    expect(assetTagProblem(['bad\x00tag'])).toMatch(/control/i);
  });
});
