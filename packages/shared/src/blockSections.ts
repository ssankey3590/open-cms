// How the entry editor splits a modular blocks field's list into sections, shown one at a
// time so a long list doesn't mount every block's controls at once. A block whose type
// has `startsSection` starts a new section, named by its title field (else its type);
// blocks before the first one are an opening section. A list with no such block is paged
// in fixed sizes instead, and a section longer than that is shown in numbered parts, so
// no section mounts more than BLOCK_PAGE_SIZE blocks. Only the editor uses this: values,
// saves and validation always cover the whole list.
import { BLOCK_KEY, type BlocksField } from './fields';

export const BLOCK_PAGE_SIZE = 10;

// Blocks start..end-1 of the list.
export interface BlockSection { start: number; end: number; label: string }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function blockSections(field: BlocksField, items: unknown[]): BlockSection[] {
  const types = new Map(field.blocks.map(b => [b.uid, b]));
  const boundaryType = (item: unknown) => {
    const def = isObj(item) ? types.get(item[BLOCK_KEY] as string) : undefined;
    return def?.startsSection ? def : undefined;
  };
  const starts = items.flatMap((item, i) => (boundaryType(item) ? [i] : []));

  if (starts.length === 0) {
    const pages: BlockSection[] = [];
    for (let start = 0; start < items.length; start += BLOCK_PAGE_SIZE) {
      const end = Math.min(start + BLOCK_PAGE_SIZE, items.length);
      pages.push({ start, end, label: `Blocks ${start + 1}–${end}` });
    }
    return pages;
  }

  const sections: BlockSection[] = [];
  if (starts[0]! > 0) sections.push({ start: 0, end: starts[0]!, label: 'Opening blocks' });
  starts.forEach((start, n) => {
    const item = items[start] as Record<string, unknown>;
    const def = boundaryType(item)!;
    const title = def.titleField && typeof item[def.titleField] === 'string' ? (item[def.titleField] as string).trim() : '';
    sections.push({ start, end: starts[n + 1] ?? items.length, label: title || def.displayName });
  });
  return sections.flatMap(inParts);
}

// A section longer than BLOCK_PAGE_SIZE as parts of that size ("Intro, part 2 of 3").
function inParts(section: BlockSection): BlockSection[] {
  const count = Math.ceil((section.end - section.start) / BLOCK_PAGE_SIZE);
  if (count <= 1) return [section];
  return Array.from({ length: count }, (_, k) => ({
    start: section.start + k * BLOCK_PAGE_SIZE,
    end: Math.min(section.start + (k + 1) * BLOCK_PAGE_SIZE, section.end),
    label: `${section.label}, part ${k + 1} of ${count}`,
  }));
}

// The section holding the block at `index` (the last one past the end; 0 for none).
export function sectionOf(sections: BlockSection[], index: number): number {
  const found = sections.findIndex(s => index >= s.start && index < s.end);
  return found >= 0 ? found : Math.max(0, sections.length - 1);
}

// The sections that hold a block with an error (keys like 'body.3.text', see entryErrors).
export function sectionsWithProblems(sections: BlockSection[], path: string, errors: Record<string, string>): number[] {
  const prefix = `${path}.`;
  const indexes = new Set<number>();
  for (const key of Object.keys(errors)) {
    if (!key.startsWith(prefix)) continue;
    const index = Number(key.slice(prefix.length).split('.')[0]);
    if (Number.isInteger(index)) indexes.add(index);
  }
  return sections.flatMap((s, n) => ([...indexes].some(i => i >= s.start && i < s.end) ? [n] : []));
}
