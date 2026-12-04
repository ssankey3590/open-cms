// What the document preview and the document editor share: the template to show, and
// what the browser knows of the entry's links and pictures.
import { useMemo, useState } from 'react';
import { isFileTemplate, type DocumentImages, type ReferenceTitles } from '@opencms/shared';
import type { DocumentTemplate, TemplateSummary } from '../../types/api';
import { previewImages } from '../../utils/documentImages';
import { useApi } from '../../utils/useApi';
import { useAssets } from '../../components/form/assetContext';
import { useDiagrams } from '../../components/form/diagramContext';
import { useReferences } from '../../components/form/referenceContext';

// The content type's templates and the one chosen ('' for the generated default; null
// until someone chooses), kept by the entry editor: its document view, its Preview and its
// Export menu all use the same choice.
export interface TemplateChoice {
  templates: ReturnType<typeof useApi<TemplateSummary[]>>;
  chosen: string | null;
  choose: (id: string) => void;
}

export function useTemplateChoice(projectId: string, contentTypeUid: string): TemplateChoice {
  const templates = useApi<TemplateSummary[]>(`/projects/${projectId}/templates?contentType=${contentTypeUid}`);
  const [chosen, choose] = useState<string | null>(null);
  return { templates, chosen, choose };
}

// The template to use: the one chosen, if it's there (and isn't a Word or Markdown template
// when `blocksOnly`: they have no HTML rendering), else the first saved one, else the default ('').
export function pickTemplate(list: TemplateSummary[] | null | undefined, chosen: string | null, blocksOnly = false): string {
  const usable = (t: TemplateSummary) => !blocksOnly || !isFileTemplate(t.kind);
  if (chosen === '' || (chosen !== null && list?.some(t => t.id === chosen && usable(t)))) return chosen;
  return list?.find(usable)?.id ?? '';
}

// The template picked from `choice`, and it.
export function useDocumentTemplate(projectId: string, contentTypeUid: string, choice: TemplateChoice, blocksOnly = false) {
  const base = `/projects/${projectId}`;
  const { templates } = choice;
  const templateId = pickTemplate(templates.data, choice.chosen, blocksOnly);
  const template = useApi<DocumentTemplate>(
    templates.loading ? null : templateId ? `${base}/templates/${templateId}` : `${base}/templates/default?contentType=${contentTypeUid}`,
  );
  return { templates, templateId, setTemplateId: choice.choose, template };
}

// Titles of linked entries and files, and the pictures the browser can show (signed URLs).
export function usePreviewSources(): { refs: ReferenceTitles; images: DocumentImages } {
  const known = useReferences()?.titles;
  const knownAssets = useAssets()?.known;
  const knownDiagrams = useDiagrams()?.known;
  return useMemo(() => ({
    refs: Object.fromEntries([
      ...Object.entries(known ?? {}).map(([id, e]) => [id, e.title]),
      ...Object.entries(knownAssets ?? {}).map(([id, a]) => [id, a.title]),
    ]),
    images: previewImages(knownAssets ?? {}, knownDiagrams),
  }), [known, knownAssets, knownDiagrams]);
}
