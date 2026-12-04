import type { DocumentImages } from '@opencms/shared';
import type { Asset, DiagramImage } from '../types/api';

// Images for a document preview: the public (signed) URLs, which an iframe without
// cookies can load. renderHtml must be given the same origin (imageOrigin). Diagrams'
// pictures are by render id.
export function previewImages(assets: Record<string, Asset>, diagrams: Record<string, DiagramImage> = {}, origin = window.location.origin): DocumentImages {
  return {
    ...Object.fromEntries(Object.values(assets).filter(a => a.kind === 'image').map(a => [a.id, {
      src: `${origin}${a.publicUrl}?w=1200&format=webp`,
      width: a.width ?? 1200,
      height: a.height ?? 800,
      alt: a.alt || a.title,
    }])),
    ...Object.fromEntries(Object.entries(diagrams).map(([id, d]) => [id, { src: `${origin}${d.url}`, width: d.width, height: d.height, alt: '' }])),
  };
}
