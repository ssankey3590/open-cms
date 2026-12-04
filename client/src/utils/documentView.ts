// The entry editor's document view page (framework-free, so it's specified directly): the
// entry resolved in edit mode, its parts marked to be clicked, or, in the print view, exactly
// what the export prints. Both on page sheets with the header and footer on each.
import {
  documentPaths, renderHtml, resolveDocument, type DocumentImages, type DocumentIR, type DocumentTemplateDef, type EntryValues, type FieldDef, type ReferenceTitles,
} from '@opencms/shared';

export function documentViewPage(
  template: DocumentTemplateDef, schema: FieldDef[], values: EntryValues, title: string,
  refs: ReferenceTitles, images: DocumentImages, options: { print: boolean; imageOrigin?: string },
): { ir: DocumentIR; html: string; paths: Set<string> } {
  const edit = !options.print;
  const ir = resolveDocument(template, schema, values, 'pdf', title, refs, images, { edit });
  return { ir, html: renderHtml(ir, { imageOrigin: options.imageOrigin, edit, sheets: true }), paths: documentPaths(ir) };
}
