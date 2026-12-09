// Diagram fields (packages/shared/src/diagrams.ts): each distinct diagram is rendered to
// a PNG once, per project, and kept in the file store; values carry the render's id
// (the XML's sha256) and size. Saves attach them, documents and Word templates embed
// the PNGs, previews and websites load them from signed URLs.
import { createHash, timingSafeEqual } from 'node:crypto';
import { ObjectId } from 'mongodb';
import PizZip from 'pizzip';
import { BLOCK_KEY, DIAGRAM_ID_PATTERN, DIAGRAM_MARKER, collectDiagrams, isDiagramValue, type DiagramValue, type DocumentImages, type FieldDef } from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import { HttpError, badRequest } from '../http/errors';
import { DiagramRenderError, DiagramsUnavailableError, renderDiagramPng } from './render/diagram';
import { getStore } from './storage';
import { urlSignature } from './assets';

export { DiagramRenderError };

const hashOf = (xml: string) => createHash('sha256').update(xml).digest('hex');
const objectKey = (repos: ProjectRepos, id: string) => `projects/${repos.projectId.toHexString()}/diagrams/${id}.png`;

export interface DiagramRender {
  id: string;
  width: number;
  height: number;
}

// The render of `xml`, drawing it first if this project hasn't before. Throws
// DiagramRenderError (the diagram's fault) or a 503 (draw.io isn't installed).
export async function ensureRender(repos: ProjectRepos, xml: string): Promise<DiagramRender> {
  const id = hashOf(xml);
  const found = await repos.diagramRenders.findOne({ hash: id });
  if (found) return { id, width: found.width, height: found.height };
  let rendered;
  try {
    rendered = await renderDiagramPng(xml);
  } catch (err) {
    if (err instanceof DiagramsUnavailableError) throw new HttpError(503, err.message);
    throw err;
  }
  const { png, width, height } = rendered;
  const key = objectKey(repos, id);
  await getStore().put(key, png, 'image/png');
  try {
    await repos.diagramRenders.insertOne({ _id: new ObjectId(), hash: id, width, height, objectKey: key, size: png.length, createdAt: new Date() });
  } catch (err) {
    if ((err as { code?: number }).code !== 11000) throw err;   // rendered at the same time by another save
  }
  return { id, width, height };
}

// Fills in every diagram's render id and size in `values` (validated, resolved schema),
// rendering new diagrams. One that can't be drawn fails the save like an invalid value.
export async function attachDiagrams(repos: ProjectRepos, schema: FieldDef[], values: Record<string, unknown>) {
  const errors: Record<string, string> = {};
  for (const { path, value } of collectDiagrams(schema, values)) {
    try {
      Object.assign(value, await ensureRender(repos, value.xml));
    } catch (err) {
      if (!(err instanceof DiagramRenderError)) throw err;
      errors[path] = err.message;
    }
  }
  if (Object.keys(errors).length) throw badRequest('Some fields are invalid', { code: 'invalid_entry', errors });
}

// The PNG of a render, or null if this project has no such render.
export async function diagramPng(repos: ProjectRepos, id: string): Promise<Buffer | null> {
  if (!DIAGRAM_ID_PATTERN.test(id)) return null;
  const found = await repos.diagramRenders.findOne({ hash: id });
  return found ? getStore().get(found.objectKey) : null;
}

// The pictures of `diagrams` for a document, as data: URIs (Chromium renders PDFs with
// the network blocked, and Word embeds the bytes), by render id. Values saved before
// their render existed are drawn now.
export async function diagramImagesForDocument(repos: ProjectRepos, diagrams: DiagramValue[]): Promise<DocumentImages> {
  const out: DocumentImages = {};
  for (const d of diagrams) {
    try {
      const r = d.id && d.width && d.height ? { id: d.id, width: d.width, height: d.height } : await ensureRender(repos, d.xml);
      d.id = r.id;   // what resolveDocument looks the picture up by
      if (out[r.id]) continue;
      const png = await diagramPng(repos, r.id) ?? (await ensureRender(repos, d.xml), await diagramPng(repos, r.id));
      if (png) out[r.id] = { src: `data:image/png;base64,${png.toString('base64')}`, width: r.width, height: r.height, alt: '' };
    } catch (err) {
      if (!(err instanceof DiagramRenderError)) throw err;   // it prints nothing, like a missing image
    }
  }
  return out;
}

// ── Signed public URLs ───────────────────────────────────────────────────────

// A URL anyone can load (document previews in a cookieless frame, websites). The render
// id is the XML's hash, so a changed diagram has a new URL.
export function publicDiagramUrl(projectId: ObjectId, id: string): string {
  const p = projectId.toHexString();
  return `/v1/diagrams/${p}/${id}/${urlSignature(`diagram.${p}.${id}`)}.png`;
}

export function validDiagramSignature(projectId: string, id: string, sig: string): boolean {
  const expected = Buffer.from(urlSignature(`diagram.${projectId}.${id}`));
  const given = Buffer.from(sig);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// The pictures of renders this project has, by id → { url, width, height }.
export async function diagramImages(repos: ProjectRepos, ids: string[]) {
  const wanted = [...new Set(ids.filter(id => DIAGRAM_ID_PATTERN.test(id)))];
  const found = wanted.length ? await repos.diagramRenders.find({ hash: { $in: wanted } }).toArray() : [];
  return Object.fromEntries(found.map(d => [d.hash, { url: publicDiagramUrl(repos.projectId, d.hash), width: d.width, height: d.height }]));
}

// ── Delivery ─────────────────────────────────────────────────────────────────

// Diagram values as websites get them: { xml, caption, image: { url, width, height } | null },
// also the attributes of diagrams in rich text. Changes the values in place, like expandAssets.
export function expandDiagrams(projectId: ObjectId, schema: FieldDef[], fieldsList: Record<string, unknown>[]) {
  const delivered = (v: DiagramValue) =>
    ({ xml: v.xml, caption: v.caption ?? '', image: v.id && v.width && v.height ? { url: publicDiagramUrl(projectId, v.id), width: v.width, height: v.height } : null });
  const inRichText = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const n = node as { type?: string; attrs?: unknown; content?: unknown };
    if (n.type === 'diagram' && isDiagramValue(n.attrs)) n.attrs = delivered(n.attrs);
    if (Array.isArray(n.content)) n.content.forEach(inRichText);
  };
  const replace = (defs: FieldDef[], values: Record<string, unknown>) => {
    for (const f of defs) {
      const v = values[f.uid];
      if (f.type === 'diagram') {
        values[f.uid] = isDiagramValue(v) ? delivered(v) : null;
      } else if (f.type === 'rich_text') {
        inRichText(v);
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

// ── Word templates ───────────────────────────────────────────────────────────

const EMU_PER_PX = 9525;
const MAX_WIDTH_EMU = 6 * 914400;   // 6 inches: fits the text width of A4 and Letter pages

// Puts each diagram's picture where a filled-in Word template has its marker (see
// diagramMarker): each marker becomes an inline picture in its run. Markers in
// headers and footers are removed. `pictures` are by render id.
export function placeDiagramPictures(docx: Buffer, pictures: Map<string, { png: Buffer; width: number; height: number }>): Buffer {
  const zip = new PizZip(docx);
  const body = zip.file('word/document.xml')?.asText();
  if (!body) return docx;
  const markerIn = (xml: string) => new RegExp(DIAGRAM_MARKER.source).test(xml);
  for (const name of Object.keys(zip.files).filter(n => /^word\/(header|footer)\d*\.xml$/.test(n))) {
    const xml = zip.file(name)!.asText();
    if (markerIn(xml)) zip.file(name, xml.replace(new RegExp(DIAGRAM_MARKER.source, 'g'), ''));
  }
  if (!markerIn(body)) return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });

  const relsName = 'word/_rels/document.xml.rels';
  let rels = zip.file(relsName)?.asText() ?? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  const relFor = new Map<string, string>();
  let n = 0;
  const relationship = (id: string) => {
    let rid = relFor.get(id);
    if (!rid) {
      rid = `rIdOpenCMSDiagram${relFor.size + 1}`;
      zip.file(`word/media/opencms-diagram-${id.slice(0, 16)}.png`, pictures.get(id)!.png);
      rels = rels.replace('</Relationships>', `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/opencms-diagram-${id.slice(0, 16)}.png"/></Relationships>`);
      relFor.set(id, rid);
    }
    return rid;
  };
  const drawing = (id: string) => {
    const p = pictures.get(id)!;
    let cx = p.width * EMU_PER_PX;
    let cy = p.height * EMU_PER_PX;
    if (cx > MAX_WIDTH_EMU) { cy = Math.round(cy * MAX_WIDTH_EMU / cx); cx = MAX_WIDTH_EMU; }
    n++;
    return `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${9000 + n}" name="Diagram ${n}"/>` +
      '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${9000 + n}" name="Diagram ${n}"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${relationship(id)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>` +
      '</a:graphicData></a:graphic></wp:inline></w:drawing>';
  };
  // A text holding markers: the text around them stays, each marker becomes a drawing in
  // the same run (a run can mix text, breaks and drawings; rich text's lines are breaks).
  const out = body.replace(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g, (t, text: string) => {
    if (!markerIn(text)) return t;
    return text.split(new RegExp(DIAGRAM_MARKER.source)).map((part, i) => {
      if (i % 2 === 1) return pictures.has(part) ? drawing(part) : '';
      return part ? `<w:t xml:space="preserve">${part}</w:t>` : '';
    }).join('');
  });
  const namespaces = 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const withNs = out.replace(/<w:document\b([^>]*)>/, (tag, attrs: string) => {
    const missing = namespaces.split(' ').filter(ns => !attrs.includes(ns.split('=')[0]!));
    return missing.length ? `<w:document${attrs} ${missing.join(' ')}>` : tag;
  });
  zip.file('word/document.xml', withNs);
  zip.file(relsName, rels);
  const types = zip.file('[Content_Types].xml')?.asText();
  if (types && !/Extension="png"/i.test(types)) zip.file('[Content_Types].xml', types.replace('</Types>', '<Default Extension="png" ContentType="image/png"/></Types>'));
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// The pictures a filled Word template needs, by render id.
export async function diagramPictures(repos: ProjectRepos, diagrams: DiagramValue[]) {
  const out = new Map<string, { png: Buffer; width: number; height: number }>();
  for (const d of diagrams) {
    if (!d.id || !d.width || !d.height || out.has(d.id)) continue;
    const png = await diagramPng(repos, d.id);
    if (png) out.set(d.id, { png, width: d.width, height: d.height });
  }
  return out;
}
