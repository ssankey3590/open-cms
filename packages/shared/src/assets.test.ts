import { describe, expect, it } from 'vitest';
import { assetTypeFor, parseTransform, transformKey } from './assets';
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
      { path: 'photo', id: A, imagesOnly: true },
      { path: 'files.0', id: A, imagesOnly: false },
    ]);
  });
});
