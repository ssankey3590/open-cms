// Where diagram fields (and diagrams in rich text) render their diagrams and find their
// pictures. The entry editor provides it; without it (the schema builder's preview) a
// diagram field only describes itself, and rich text has no Diagram button.
import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { diagramXmlProblem, type DiagramValue } from '@opencms/shared';
import type { DiagramImage } from '../../types/api';
import { errorMessage, uploadFile } from '../../utils/api';

export interface DiagramSource {
  projectId: string;
  known: Record<string, DiagramImage>;   // pictures seen so far, by render id
  remember: (id: string, image: DiagramImage) => void;
}

export const DiagramContext = createContext<DiagramSource | null>(null);

export const useDiagrams = () => useContext(DiagramContext);

export function useDiagramSource(projectId: string, initial: Record<string, DiagramImage>): DiagramSource {
  const [known, setKnown] = useState(initial);
  const remember = useCallback((id: string, image: DiagramImage) => setKnown(k => ({ ...k, [id]: image })), []);
  return useMemo(() => ({ projectId, known, remember }), [projectId, known, remember]);
}

// What the import buttons take.
export const DRAWIO_FILE_ACCEPT = '.drawio,.dio,.xml,application/xml,text/xml';

// A diagram value with its render (the caption is the form's to keep).
export type RenderedDiagram = Required<Omit<DiagramValue, 'caption'>>;

// Has the server render `xml` (which also checks it) and remembers the picture: the value
// to store, with the render's id and size, or the problem.
export async function renderDiagram(source: DiagramSource, xml: string): Promise<{ value: RenderedDiagram } | { error: string }> {
  const problem = diagramXmlProblem(xml);
  if (problem) return { error: problem };
  try {
    const r = await uploadFile<DiagramImage & { id: string }>(`/projects/${source.projectId}/diagrams`, new File([xml], 'diagram.drawio', { type: 'application/xml' }));
    source.remember(r.id, { url: r.url, width: r.width, height: r.height });
    return { value: { xml, id: r.id, width: r.width, height: r.height } };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}
