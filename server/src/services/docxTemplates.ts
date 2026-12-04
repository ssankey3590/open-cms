// Uploaded Word templates: checking a .docx when it's uploaded, and filling it in with
// docxtemplater (MIT core only: text, loops and conditions; no images). The placeholder
// rules and the data are in @opencms/shared (docxTemplates.ts).
import Docxtemplater from 'docxtemplater';
import { Document, Packer, Paragraph } from 'docx';
import PizZip from 'pizzip';
import { DOCX_DELIMITERS, docxGuide, printTag, readTag, type DocxTag, type FieldDef } from '@opencms/shared';
import { badRequest } from '../http/errors';

export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export const DOCX_LIMITS = {
  maxBytes: 10 * 1024 * 1024,
  maxUnzippedBytes: 100 * 1024 * 1024,   // against zip bombs
  maxFiles: 2_000,
};

const invalid = (message: string, errors: string[] = []) => badRequest(message, { code: 'invalid_docx', errors });

// What the file may contain. The filled document goes to other people, so anything that
// runs or fetches when it's opened is refused: macros, embedded objects and ActiveX
// controls, and links to outside files (hyperlinks in the text are fine).
function checkPackage(zip: PizZip) {
  const files = Object.values(zip.files);
  if (files.length > DOCX_LIMITS.maxFiles) throw invalid('The file has too many parts to be a Word document');
  const unzipped = files.reduce((n, f) => n + ((f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0), 0);
  if (unzipped > DOCX_LIMITS.maxUnzippedBytes) throw invalid('The file unpacks to more than 100 MB');
  if (!zip.file('word/document.xml') || !zip.file('[Content_Types].xml')) throw invalid('This isn’t a Word document (.docx)');
  const names = files.map(f => f.name);
  if (names.some(n => /(^|\/)vbaProject\.bin$/i.test(n)) || /macroEnabled/i.test(zip.file('[Content_Types].xml')!.asText())) {
    throw invalid('Documents with macros can’t be used as templates. Save it as a .docx (Word Document) first.');
  }
  if (names.some(n => /^word\/(embeddings|activeX)\//i.test(n))) throw invalid('Remove embedded objects (OLE or ActiveX) from the document first');
  for (const name of names.filter(n => n.endsWith('.rels'))) {
    for (const rel of zip.file(name)!.asText().match(/<Relationship\b[^>]*>/g) ?? []) {
      if (/TargetMode\s*=\s*["']External["']/i.test(rel) && !/Type\s*=\s*["'][^"']*\/hyperlink["']/i.test(rel)) {
        throw invalid('The document links to outside files (e.g. a linked picture or an attached template). Embed them or remove the links first.');
      }
    }
  }
}

function templater(file: Buffer): Docxtemplater {
  let zip: PizZip;
  try {
    zip = new PizZip(file);
  } catch {
    throw invalid('This isn’t a Word document (.docx)');
  }
  checkPackage(zip);
  try {
    return new Docxtemplater(zip, {
      delimiters: DOCX_DELIMITERS,
      paragraphLoop: true,   // a paragraph holding only {{#x}} or {{/x}} disappears from the result
      linebreaks: true,      // line breaks in multi-line text stay line breaks
      errorLogging: false,
      nullGetter: () => '',
      parser: tag => ({
        get: (scope: unknown, context: { meta?: { part?: { module?: string } } }) => {
          const v = readTag(tag, scope);
          return v === undefined || context.meta?.part?.module === 'loop' ? v : printTag(v);
        },
      }),
    });
  } catch (err) {
    const errors = ((err as { properties?: { errors?: { properties?: { explanation?: string } }[] } }).properties?.errors ?? [err])
      .map(e => (e as { properties?: { explanation?: string } }).properties?.explanation ?? (e as Error).message);
    throw invalid('The template’s placeholders have mistakes', errors);
  }
}

interface Part { type: string; value?: string; module?: string; inverted?: boolean; subparsed?: Part[] }

// Checks an upload and returns its placeholders (body, headers and footers).
export function inspectDocx(file: Buffer): DocxTag[] {
  if (file.length > DOCX_LIMITS.maxBytes) throw invalid('A template can be at most 10 MB');
  const doc = templater(file);
  const tags = (parts: Part[]): DocxTag[] => parts.filter(p => p.type === 'placeholder').map(p => ({
    tag: p.value ?? '', loop: p.module === 'loop', ...(p.inverted && { inverted: true }), children: p.subparsed ? tags(p.subparsed) : [],
  }));
  const compiled = (doc as unknown as { compiled: Record<string, { postparsed: Part[] }> }).compiled;
  return Object.values(compiled).flatMap(c => tags(c.postparsed));
}

// Fills a template in. Problems here are the template's, so they read as such.
export function fillDocx(file: Buffer, data: Record<string, unknown>): Buffer {
  const doc = templater(file);
  try {
    doc.render(data);
  } catch (err) {
    throw new Error(`The Word template couldn’t be filled in: ${(err as Error).message}`, { cause: err });
  }
  return doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// A .docx with every placeholder of a content type, to start a template from.
export async function starterDocx(title: string, schema: FieldDef[]): Promise<Buffer> {
  const doc = new Document({
    sections: [{
      children: docxGuide(title, schema).map(l => new Paragraph({ text: l.text, indent: l.depth ? { left: l.depth * 360 } : undefined })),
    }],
  });
  return Packer.toBuffer(doc);
}