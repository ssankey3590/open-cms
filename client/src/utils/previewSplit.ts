// Shared sizing, zoom, and desktop split-pane math for the unified Document Preview
// (used identically by the entry editor's preview and the template editor's preview).
import { renderHtml, type DocumentIR } from '@opencms/shared';

export const PREVIEW_FRAME_HEIGHT = 'calc(100vh - 220px)';
export const PREVIEW_FRAME_MIN_HEIGHT = 520;
export const PREVIEW_PAGE_REFERENCE_WIDTH = 860;

export const PREVIEW_ZOOM_MODES = ['fit', 75, 100, 125] as const;
export type PreviewZoom = (typeof PREVIEW_ZOOM_MODES)[number];

export const SPLIT_DEFAULTS = {
  minPercent: 25,
  maxPercent: 75,
  defaultPercent: 50,
  keyboardStep: 5,
} as const;

export interface SplitBounds {
  min?: number;
  max?: number;
  step?: number;
}

export function clampSplitPercent(value: number, bounds?: SplitBounds): number {
  const min = bounds?.min ?? SPLIT_DEFAULTS.minPercent;
  const max = bounds?.max ?? SPLIT_DEFAULTS.maxPercent;
  if (!Number.isFinite(value)) return clampSplitPercent(SPLIT_DEFAULTS.defaultPercent, { min, max });
  const clamped = Math.min(max, Math.max(min, value));
  return Math.round(clamped * 10) / 10;
}

export function splitPercentFromPointer(
  clientX: number,
  containerLeft: number,
  containerWidth: number,
  bounds?: SplitBounds,
): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) {
    return clampSplitPercent(SPLIT_DEFAULTS.defaultPercent, bounds);
  }
  const raw = ((clientX - containerLeft) / containerWidth) * 100;
  return clampSplitPercent(raw, bounds);
}

export function nextSplitPercentFromKey(
  current: number,
  key: string,
  defaultPercent: number = SPLIT_DEFAULTS.defaultPercent,
  bounds?: SplitBounds,
): number | null {
  const min = bounds?.min ?? SPLIT_DEFAULTS.minPercent;
  const max = bounds?.max ?? SPLIT_DEFAULTS.maxPercent;
  const step = bounds?.step ?? SPLIT_DEFAULTS.keyboardStep;
  switch (key) {
    case 'ArrowLeft':
      return clampSplitPercent(current - step, { min, max });
    case 'ArrowRight':
      return clampSplitPercent(current + step, { min, max });
    case 'Home':
      return clampSplitPercent(min, { min, max });
    case 'End':
      return clampSplitPercent(max, { min, max });
    case 'Enter':
    case '0':
      return clampSplitPercent(defaultPercent, { min, max });
    default:
      return null;
  }
}

export interface SplitStorageReader {
  getItem: (key: string) => string | null;
}

export interface SplitStorageWriter {
  setItem: (key: string, value: string) => void;
}

function browserStorage(): (SplitStorageReader & SplitStorageWriter) | undefined {
  return (globalThis as { localStorage?: SplitStorageReader & SplitStorageWriter }).localStorage;
}

export function loadSplitPercent(
  storageKey: string,
  defaultPercent: number = SPLIT_DEFAULTS.defaultPercent,
  bounds?: SplitBounds,
  storage?: SplitStorageReader,
): number {
  const fallback = clampSplitPercent(defaultPercent, bounds);
  try {
    const store = storage ?? browserStorage();
    const raw = store?.getItem(`opencms-split:${storageKey}`);
    if (!raw) return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampSplitPercent(parsed, bounds) : fallback;
  } catch {
    return fallback;
  }
}

export function saveSplitPercent(
  storageKey: string,
  percent: number,
  storage?: SplitStorageWriter,
): void {
  try {
    const store = storage ?? browserStorage();
    store?.setItem(`opencms-split:${storageKey}`, String(percent));
  } catch {
    // Storage unavailable (private browsing / quota): keep the in-memory split.
  }
}

export function computePreviewZoom(
  mode: PreviewZoom,
  containerWidth: number,
  pageWidthPx: number = PREVIEW_PAGE_REFERENCE_WIDTH,
): number {
  if (mode !== 'fit') return mode / 100;
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return 1;
  const usable = Math.max(0, containerWidth - 16);
  return Math.min(1, Math.max(0.35, usable / pageWidthPx));
}

export function countDocumentSheets(html: string): number {
  if (!html) return 0;
  const matches = html.match(/<section\s+class="sheet"/g);
  return matches ? matches.length : 1;
}

// Unified preview rendering for both the Entry previewer and the Template previewer:
// always renders on page sheets (with headers, footers, margins, and page breaks) so
// both views show an identical, print-faithful preview.
export function renderDocumentPreviewHtml(ir: DocumentIR, imageOrigin?: string): string {
  return renderHtml(ir, { imageOrigin, sheets: true });
}
