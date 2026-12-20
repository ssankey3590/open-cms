// Templates and exports: picking the template for an export, rendering it, and the
// job that does that in the background.
import { ObjectId } from 'mongodb';
import {
  DocumentTooLargeError,
  checkDocxTags,
  collectAssets,
  collectDiagrams,
  docxData,
  collectReferences,
  localizedValues,
  defaultTemplate,
  FILE_TEMPLATE_KINDS,
  MarkdownMedia,
  OUTPUT_FORMAT_EXTENSIONS,
  fileSafeName,
  markdownData,
  MARKDOWN_TYPE,
  markdownExportNames,
  renderHtml,
  renderMarkdown,
  resolveDocument,
  templateFormats as formatsOf,
  validateTemplate,
  type DocumentImages,
  type DocumentTemplateDef,
  type FieldDef,
  type OutputFormat,
} from '@opencms/shared';
import { collections } from '../db/mongo';
import { forProject, type ProjectRepos } from '../db/projectScope';
import type { DocumentTemplateDoc, ExportDoc } from '../db/schema';
import { badRequest } from '../http/errors';
import { loadContentTypeContext, notTrashed, type ContentTypeContext } from './entries';
import { registerJob } from './jobs';
import { renderDocx } from './render/docx';
import { fillDocx } from './docxTemplates';
import { fillMarkdown, markdownExportFile } from './markdownTemplates';
import { htmlToPdf, svgToPng } from './render/pdf';
import { getStore } from './storage';
import { imagesForDocument } from './assets';
import { diagramImagesForDocument, diagramPictures, placeDiagramPictures } from './diagrams';
import { chainFor } from './locales';
import { loadTaxonomyMap, taxonomyTermTitles } from './taxonomies';
import { emitEvent } from './webhooks';

export const DEFAULT_TEMPLATE_NAME = 'Default';

export const CONTENT_TYPES: Record<OutputFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  md: 'application/zip',   // the .md file and its pictures; without pictures, see exportContentType
};

// A Markdown export without pictures is the .md file alone (its name ends in .md).
export function exportContentType(exp: Pick<ExportDoc, 'format' | 'filename'>): string {
  return exp.format === 'md' && exp.filename?.endsWith('.md') ? MARKDOWN_TYPE : CONTENT_TYPES[exp.format];
}

export function defaultTemplateFor(ctx: ContentTypeContext): DocumentTemplateDef {
  return defaultTemplate(ctx.doc.title, ctx.doc.titleField, ctx.resolved);
}

// 400 { code: 'invalid_template', errors } for a malformed template. Paths that don't
// match the content type are only warnings (see validateTemplate).
export function checkTemplate(input: unknown, schema: FieldDef[]): DocumentTemplateDef {
  const r = validateTemplate(input, schema);
  if (!r.template) throw badRequest('Invalid template', { code: 'invalid_template', errors: r.errors });
  return r.template;
}

export function templateDto(t: DocumentTemplateDoc, schema: FieldDef[] | null) {
  const file = t.docx ?? t.markdown;
  const warnings = !schema ? [] : file ? checkDocxTags(file.tags, schema) : validateTemplate({ layout: t.layout, theme: t.theme, page: t.page }, schema).warnings;
  return {
    id: t._id.toHexString(),
    name: t.name,
    kind: t.kind ?? 'blocks',
    contentTypeUid: t.contentTypeUid,
    layout: t.layout,
    theme: t.theme,
    page: t.page,
    ...(file && { file: { filename: file.filename, size: file.size }, placeholders: file.tags.length }),
    version: t.version,
    warnings,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

// A file name that is safe in Content-Disposition and on every file system.
export function exportFilename(title: string, templateName: string, extension: string): string {
  const base = fileSafeName(`${title || 'Untitled'} - ${templateName}`) || 'document';
  return `${base}.${extension}`;
}

export function exportDto(e: ExportDoc, names: Map<string, string>) {
  return {
    id: e._id.toHexString(),
    format: e.format,
    status: e.status,
    templateName: e.templateName,
    entryTitle: e.entryTitle,
    ...(e.entryVersion !== undefined && { entryVersion: e.entryVersion }),
    ...(e.filename && { filename: e.filename, size: e.size }),
    ...(e.error && { error: e.error }),
    createdBy: { id: e.createdBy.toHexString(), name: names.get(e.createdBy.toHexString()) ?? null },
    createdAt: e.createdAt,
    ...(e.completedAt && { completedAt: e.completedAt }),
    ...(e.expiredAt && { expiredAt: e.expiredAt }),
  };
}

// Word templates fill in as Word files only (PDF would need a converter), Markdown
// templates as Markdown only.
export const templateFormats = (t: Pick<DocumentTemplateDoc, 'kind'> | null): OutputFormat[] => formatsOf(t?.kind);

// The template an export uses: a saved one, or the default when templateId is null.
export async function templateForExport(repos: ProjectRepos, ctx: ContentTypeContext, templateId: ObjectId | null) {
  if (!templateId) return { def: defaultTemplateFor(ctx), name: DEFAULT_TEMPLATE_NAME, formats: templateFormats(null) };
  const t = await repos.templates.findOne({ _id: templateId, contentTypeUid: ctx.doc.uid });
  if (!t) return null;
  return { def: { layout: t.layout, theme: t.theme, page: t.page }, name: t.name, kind: t.kind, formats: templateFormats(t), docx: t.docx, markdown: t.markdown };
}

// 400 when the template can't make that kind of file.
export function checkFormat(template: { name: string; kind?: DocumentTemplateDoc['kind']; formats: OutputFormat[] }, format: OutputFormat) {
  if (!template.formats.includes(format)) {
    const label = template.kind ? FILE_TEMPLATE_KINDS[template.kind].label : 'This';
    throw badRequest(`"${template.name}" is a ${label} template: it makes ${label} files only`, { code: 'format_unavailable', formats: template.formats });
  }
}

// Titles for the entries `fields` references. A render for the Delivery API only uses
// entries published in that environment, so drafts never show through.
export async function referenceTitles(repos: ProjectRepos, ctx: ContentTypeContext, fields: Record<string, unknown>, environment?: string) {
  const assetIds = [...new Set(collectAssets(ctx.resolved, fields).map(r => r.id))].map(id => new ObjectId(id));
  const [assets, taxonomies] = await Promise.all([
    assetIds.length ? repos.assets.find({ _id: { $in: assetIds } }, { projection: { title: 1 } }).toArray() : [],
    loadTaxonomyMap(repos),
  ]);
  const taxTitles = taxonomyTermTitles(taxonomies);
  const assetTitles = assets.map(a => [a._id.toHexString(), a.title] as const);
  const ids = [...new Set(collectReferences(ctx.resolved, fields).map(r => r.id))].map(id => new ObjectId(id));
  if (ids.length === 0) return { ...taxTitles, ...Object.fromEntries(assetTitles) };
  const docs = environment
    ? (await repos.published.find({ environment, entryId: { $in: ids } }, { projection: { entryId: 1, title: 1 } }).toArray()).map(p => [p.entryId, p.title] as const)
    : (await repos.entries.find({ _id: { $in: ids }, ...notTrashed }, { projection: { title: 1 } }).toArray()).map(e => [e._id, e.title] as const);
  return { ...taxTitles, ...Object.fromEntries([...docs.map(([id, title]) => [id.toHexString(), title] as const), ...assetTitles]) };
}

export async function renderDocument(
  def: DocumentTemplateDef, ctx: ContentTypeContext, fields: Record<string, unknown>, format: Exclude<OutputFormat, 'md'>, title: string,
  refs: Record<string, string> = {}, images: DocumentImages = {},
): Promise<Buffer> {
  const ir = resolveDocument(def, ctx.resolved, fields, format, title, refs, images);
  return format === 'pdf' ? htmlToPdf(renderHtml(ir), ir) : renderDocx(ir, { rasterize: svgToPng });
}

// Errors users can act on; anything else is reported generically (details go to the log).
class ExportProblem extends Error {}

async function runExport(payload: Record<string, unknown>) {
  const projectId = new ObjectId(String(payload.projectId));
  const exportId = new ObjectId(String(payload.exportId));
  const repos = forProject(projectId);
  const exp = await repos.exports.findOne({ _id: exportId });
  if (!exp || exp.status === 'done') return;
  await repos.exports.updateOne({ _id: exportId }, { $set: { status: 'running' } });

  try {
    // Delivery API renders use the published copy, never the draft.
    const entry = exp.environment
      ? await publishedAsEntry(repos, exp.environment, exp.entryId)
      : await repos.entries.findOne({ _id: exp.entryId, ...notTrashed });
    if (!entry) throw new ExportProblem(exp.environment ? `The entry is no longer published in ${exp.environment}.` : 'The entry was deleted.');
    const ctx = await loadContentTypeContext(repos, entry.contentTypeUid);
    if (!ctx) throw new ExportProblem('The content type was deleted.');
    const template = await templateForExport(repos, ctx, exp.templateId);
    if (!template) throw new ExportProblem('The template was deleted.');

    // In the export's locale: translated values, falling back to the default locale's.
    const project = await collections().projects.findOne({ _id: projectId });
    const values = exp.locale && project ? localizedValues(ctx.resolved, entry.fields, entry.translations, chainFor(project, exp.locale)) : entry.fields;
    const refs = await referenceTitles(repos, ctx, values, exp.environment);
    const system = { title: entry.title, locale: exp.locale ?? (project ? chainFor(project, undefined)[0]! : ''), date: new Date().toISOString().slice(0, 10) };
    // The pictures the document can show, embedded (data: URIs).
    const documentImages = async () => ({
      ...await imagesForDocument(repos, collectAssets(ctx.resolved, values).map(u => u.id)),
      ...await diagramImagesForDocument(repos, collectDiagrams(ctx.resolved, values).map(d => d.value)),
    });
    let file: Buffer;
    let extension = OUTPUT_FORMAT_EXTENSIONS[exp.format];
    let contentType = CONTENT_TYPES[exp.format];
    if (exp.format === 'md') {
      if (template.docx) throw new ExportProblem('Word templates make Word files only.');
      const images = await documentImages();
      // Named after the entry itself; the zip's name says the template and language.
      const names = markdownExportNames(entry.title);
      const media = new MarkdownMedia(names.folder);
      let markdown: string;
      if (template.markdown) {
        try {
          markdown = fillMarkdown(template.markdown.text, markdownData(ctx.resolved, values, refs, system, images, media));
        } catch (err) {
          throw new ExportProblem((err as Error).message);
        }
      } else {
        markdown = renderMarkdown(resolveDocument(template.def, ctx.resolved, values, 'md', entry.title, refs, images), media);
      }
      ({ file, extension, contentType } = markdownExportFile(names.file, markdown, media));
    } else if (template.markdown) {
      throw new ExportProblem('Markdown templates make Markdown files only.');
    } else if (template.docx) {
      if (exp.format !== 'docx') throw new ExportProblem('Word templates make Word files only.');
      const data = docxData(ctx.resolved, values, refs, system);
      try {
        file = fillDocx(await getStore().get(template.docx.objectKey), data);
      } catch (err) {
        throw new ExportProblem((err as Error).message);
      }
      file = placeDiagramPictures(file, await diagramPictures(repos, collectDiagrams(ctx.resolved, values).map(d => d.value)));
    } else {
      file = await renderDocument(template.def, ctx, values, exp.format, entry.title, refs, await documentImages());
    }
    const objectKey = `projects/${projectId.toHexString()}/exports/${exportId.toHexString()}.${extension}`;
    await getStore().put(objectKey, file, contentType);
    await repos.exports.updateOne({ _id: exportId }, {
      $set: {
        status: 'done', objectKey, filename: exportFilename(exp.locale ? `${entry.title} (${exp.locale})` : entry.title, template.name, extension), size: file.length,
        entryVersion: entry.version, completedAt: new Date(),
      },
      $unset: { error: '' },
    });
    await emitCompleted(exp, 'done');
  } catch (err) {
    // Retrying won't fix these, so fail now instead of after every attempt.
    if (err instanceof ExportProblem || err instanceof DocumentTooLargeError) {
      await markFailed(exp, err.message);
      return;
    }
    await repos.exports.updateOne({ _id: exportId }, { $set: { status: 'queued' } });
    throw err;
  }
}

async function markFailed(exp: ExportDoc, message: string) {
  await collections().exports.updateOne({ _id: exp._id }, { $set: { status: 'failed', error: message, completedAt: new Date() } });
  await emitCompleted(exp, 'failed');
}

// The fields of a published copy, in the shape the renderer takes from an entry.
async function publishedAsEntry(repos: ProjectRepos, environment: string, entryId: ObjectId) {
  const p = await repos.published.findOne({ environment, entryId });
  return p && { contentTypeUid: p.contentTypeUid, fields: p.fields, translations: p.translations, title: p.title, version: p.entryVersion };
}

async function emitCompleted(exp: ExportDoc, status: 'done' | 'failed') {
  await emitEvent(exp.projectId, 'export.completed', {
    export: {
      id: exp._id.toHexString(), entryId: exp.entryId.toHexString(), format: exp.format, template: exp.templateName, status,
      ...(exp.environment && { environment: exp.environment }),
    },
  });
}

registerJob('export', {
  run: runExport,
  failed: async (payload) => {
    const exp = await collections().exports.findOne({ _id: new ObjectId(String(payload.exportId)) });
    if (exp) await markFailed(exp, 'The document couldn’t be generated. Try again, or ask an administrator to check the server log.');
  },
});