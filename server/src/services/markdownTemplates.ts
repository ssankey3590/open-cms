// Markdown exports and uploaded Markdown templates: checking a .md when it's uploaded,
// filling it in with docxtemplater's text templater (the same placeholders and parser as
// Word templates), and making the file people download: the Markdown file alone, or a zip
// of it with its pictures. The Markdown itself is made in @opencms/shared (markdown.ts).
import TxtTemplater from 'docxtemplater/js/text.js';
import PizZip from 'pizzip';
import {
  DOCX_DELIMITERS,
  MARKDOWN_LIMITS,
  MARKDOWN_TYPE,
  markdownTemplateTags,
  printMarkdownTag,
  readTag,
  standaloneTags,
  type DocxTag,
  type MarkdownMedia,
} from '@opencms/shared';
import { HttpError, badRequest } from '../http/errors';

const invalid = (message: string, errors: string[] = []) => badRequest(message, { code: 'invalid_markdown', errors });

function templater(text: string): TxtTemplater {
  return new TxtTemplater(standaloneTags(text), {
    delimiters: DOCX_DELIMITERS,
    nullGetter: () => '',
    parser: tag => ({
      get: (scope: unknown, context: { meta?: { part?: { module?: string } } }) => {
        const v = readTag(tag, scope);
        return v === undefined || context.meta?.part?.module === 'loop' ? v : printMarkdownTag(v);
      },
    }),
  });
}

const explanations = (err: unknown): string[] =>
  ((err as { properties?: { errors?: unknown[] } }).properties?.errors ?? [err])
    .map(e => (e as { properties?: { explanation?: string } }).properties?.explanation ?? (e as Error).message);

// Checks an upload: UTF-8 text, at most MARKDOWN_LIMITS.maxBytes, placeholders without
// mistakes. Returns the text (without a byte order mark) and its placeholders.
export function inspectMarkdown(file: Buffer): { text: string; tags: DocxTag[] } {
  if (file.length > MARKDOWN_LIMITS.maxBytes) throw new HttpError(413, 'A Markdown template can be at most 1 MB');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(file).replace(/^\uFEFF/, '');
  } catch {
    throw invalid('This isn’t a text file. Save the template as plain text (UTF-8) with a .md name.');
  }
  // eslint-disable-next-line no-control-regex -- control characters are what this looks for
  if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(text)) throw invalid('This isn’t a text file. Save the template as plain text (UTF-8) with a .md name.');
  try {
    templater(text);
  } catch (err) {
    throw invalid('The template’s placeholders have mistakes', explanations(err));
  }
  return { text, tags: markdownTemplateTags(text) };
}

// Fills a template in. Problems here are the template's, so they read as such.
export function fillMarkdown(text: string, data: Record<string, unknown>): string {
  try {
    return templater(text).render(data);
  } catch (err) {
    throw new Error(`The Markdown template couldn’t be filled in: ${explanations(err).join('; ')}`, { cause: err });
  }
}

// What people download: the Markdown file alone when the document shows no pictures,
// else a zip of it with its pictures.
export function markdownExportFile(filename: string, markdown: string, media: MarkdownMedia): { file: Buffer; extension: 'md' | 'zip'; contentType: string } {
  if (media.files.length === 0) return { file: Buffer.from(markdown, 'utf8'), extension: 'md', contentType: MARKDOWN_TYPE };
  return { file: markdownZip(filename, markdown, media), extension: 'zip', contentType: 'application/zip' };
}

// The zip: the Markdown file, and its pictures in the media's folder.
export function markdownZip(filename: string, markdown: string, media: MarkdownMedia): Buffer {
  const zip = new PizZip();
  zip.file(filename, markdown);
  for (const f of media.files) {
    const data = f.svg !== undefined ? Buffer.from(f.svg, 'utf8') : Buffer.from(f.src!.slice(f.src!.indexOf(',') + 1), 'base64');
    zip.file(f.path, data);
  }
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}
