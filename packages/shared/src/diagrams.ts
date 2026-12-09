// Diagram fields: a draw.io diagram, stored as its XML (what draw.io saves to a .drawio
// file). The server renders each distinct diagram once to a PNG with draw.io's own
// export page and records the render's id (the XML's sha256) and size in the value, so
// documents, previews and the Delivery API all show the same picture. Editors draw in
// the draw.io editor (bundled with the app) or import a .drawio file; Claude writes the
// XML itself. A diagram can have a caption (captions.ts), printed under its picture.
import { cleanCaption } from './captions';

export interface DiagramValue {
  xml: string;
  caption?: string;             // left out when empty
  // Set by the server when it saves the value; anything a client sends is replaced.
  id?: string;                  // sha256 of `xml`, hex: names the rendered PNG
  width?: number;               // the rendered picture's size in CSS pixels (the PNG is 2×)
  height?: number;
}

export const DIAGRAM_LIMITS = {
  maxXmlLength: 1_000_000,      // characters; draw.io compresses big diagrams well below this
  maxSide: 8000,                // CSS pixels: bigger diagrams are refused rather than rendered
} as const;

export const DIAGRAM_ID_PATTERN = /^[a-f0-9]{64}$/;

// What a diagram's XML looks like at the top: an <mxfile> (a .drawio file, possibly
// with several pages) or a bare <mxGraphModel>, optionally after an XML declaration.
const DRAWIO_ROOT = /^(?:\uFEFF)?\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<(mxfile|mxGraphModel)[\s>]/;

export function looksLikeDrawio(xml: string): boolean {
  return DRAWIO_ROOT.test(xml);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function isDiagramValue(v: unknown): v is DiagramValue {
  return isObject(v) && typeof v.xml === 'string';
}

// Why `xml` can't be a diagram, or null when it can (the server's render is the real test).
export function diagramXmlProblem(xml: unknown): string | null {
  if (typeof xml !== 'string' || xml.trim() === '') return 'A diagram is draw.io XML';
  if (xml.length > DIAGRAM_LIMITS.maxXmlLength) return `A diagram can be at most ${DIAGRAM_LIMITS.maxXmlLength.toLocaleString('en')} characters of XML`;
  if (!looksLikeDrawio(xml)) return 'This isn’t a draw.io diagram (it should start with <mxfile> or <mxGraphModel>)';
  return null;
}

// A diagram value rebuilt from `value` (a diagram field's value, or a diagram's attributes
// in rich text): the XML and its caption, plus the render's id and size when they're well
// formed (the server sets them again on every save). An error when it isn't a diagram.
export function cleanDiagramValue(value: unknown): { value: DiagramValue } | { error: string } {
  if (!isDiagramValue(value)) return { error: 'A diagram is { xml: "<mxfile>…</mxfile>" }' };
  const problem = diagramXmlProblem(value.xml);
  if (problem) return { error: problem };
  const caption = cleanCaption(value.caption);
  if ('error' in caption) return caption;
  const out: DiagramValue = { xml: value.xml, ...(caption.caption && { caption: caption.caption }) };
  const size = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n > 0;
  if (typeof value.id === 'string' && DIAGRAM_ID_PATTERN.test(value.id) && size(value.width) && size(value.height)) {
    Object.assign(out, { id: value.id, width: value.width, height: value.height });
  }
  return { value: out };
}
