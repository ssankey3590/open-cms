// The entry editor's views (its steps, then a flexible document's pages) and entry paths:
// which view shows a path, and which paths a view covers. The document view uses them to
// jump to a step and to follow the step being read as the document scrolls.

export interface StepFields { fields: { uid: string }[] }

// Whether `path` is one of `paths` or under one ("contacts.0.email" is under "contacts").
export const isUnder = (path: string, paths: readonly string[]) => paths.some(p => path === p || path.startsWith(`${p}.`));

// The entry paths a view covers: a step's top-level fields, or one page (`pages.<n>`).
export function stepPaths(index: number, steps: readonly StepFields[], libraryUid: string | undefined): string[] {
  if (index < steps.length) return steps[index]!.fields.map(f => f.uid);
  return libraryUid ? [`${libraryUid}.${index - steps.length}`] : [];
}

// The view showing `path`, or -1 (a field no step has, or a page that isn't there).
export function stepOfPath(path: string, steps: readonly StepFields[], libraryUid: string | undefined, pageCount: number): number {
  const [uid, next] = path.split('.');
  if (libraryUid && uid === libraryUid) {
    const page = Number(next);
    return next !== undefined && Number.isInteger(page) && page >= 0 && page < pageCount ? steps.length + page : -1;
  }
  return steps.findIndex(s => s.fields.some(f => f.uid === uid));
}
