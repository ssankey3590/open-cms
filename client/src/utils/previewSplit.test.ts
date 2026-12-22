import { describe, expect, it } from 'vitest';
import { DEFAULT_PAGE, DEFAULT_THEME, resolveDocument, type FieldDef, type TemplateBlock } from '@opencms/shared';
import {
  PREVIEW_FRAME_HEIGHT,
  PREVIEW_FRAME_MIN_HEIGHT,
  SPLIT_DEFAULTS,
  clampSplitPercent,
  computePreviewZoom,
  countDocumentSheets,
  loadSplitPercent,
  nextSplitPercentFromKey,
  renderDocumentPreviewHtml,
  saveSplitPercent,
  splitPercentFromPointer,
} from './previewSplit';

describe('previewSplit', () => {
  it('clamps split percentages within bounds and falls back on invalid values', () => {
    expect(clampSplitPercent(50)).toBe(50);
    expect(clampSplitPercent(10)).toBe(SPLIT_DEFAULTS.minPercent);
    expect(clampSplitPercent(95)).toBe(SPLIT_DEFAULTS.maxPercent);
    expect(clampSplitPercent(Number.NaN)).toBe(SPLIT_DEFAULTS.defaultPercent);
    expect(clampSplitPercent(42.34, { min: 30, max: 70 })).toBe(42.3);
  });

  it('computes a clamped split percentage from pointer position', () => {
    expect(splitPercentFromPointer(600, 100, 1000)).toBe(50);
    expect(splitPercentFromPointer(150, 100, 1000)).toBe(SPLIT_DEFAULTS.minPercent);
    expect(splitPercentFromPointer(1050, 100, 1000)).toBe(SPLIT_DEFAULTS.maxPercent);
    expect(splitPercentFromPointer(500, 0, 0)).toBe(SPLIT_DEFAULTS.defaultPercent);
  });

  it('steps and resets split percentage from keyboard controls', () => {
    expect(nextSplitPercentFromKey(50, 'ArrowLeft')).toBe(45);
    expect(nextSplitPercentFromKey(50, 'ArrowRight')).toBe(55);
    expect(nextSplitPercentFromKey(50, 'Home')).toBe(SPLIT_DEFAULTS.minPercent);
    expect(nextSplitPercentFromKey(50, 'End')).toBe(SPLIT_DEFAULTS.maxPercent);
    expect(nextSplitPercentFromKey(65, 'Enter', 50)).toBe(50);
    expect(nextSplitPercentFromKey(65, '0', 55)).toBe(55);
    expect(nextSplitPercentFromKey(50, 'Escape')).toBeNull();
  });

  it('persists and restores split percentages safely', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    };
    expect(loadSplitPercent('entry-preview', 50, undefined, storage)).toBe(50);
    saveSplitPercent('entry-preview', 62.5, storage);
    expect(loadSplitPercent('entry-preview', 50, undefined, storage)).toBe(62.5);
    store.set('opencms-split:entry-preview', 'not-a-number');
    expect(loadSplitPercent('entry-preview', 55, undefined, storage)).toBe(55);
  });

  it('computes fit and explicit zoom ratios cleanly', () => {
    expect(computePreviewZoom('fit', 1000)).toBe(1);
    expect(computePreviewZoom('fit', 446)).toBeCloseTo(0.5, 2);
    expect(computePreviewZoom('fit', 100)).toBe(0.35);
    expect(computePreviewZoom(75, 1000)).toBe(0.75);
    expect(computePreviewZoom(100, 500)).toBe(1);
    expect(computePreviewZoom(125, 500)).toBe(1.25);
  });

  it('renders identical page-sheet preview HTML for entries and templates and counts pages', () => {
    const schema: FieldDef[] = [{ uid: 'title', displayName: 'Title', type: 'text', required: true }];
    const layout: TemplateBlock[] = [
      { type: 'heading', level: 1, text: '{{title}}' },
      { type: 'pageBreak' },
      { type: 'text', text: 'Second page' },
    ];
    const ir = resolveDocument({ layout, theme: DEFAULT_THEME, page: DEFAULT_PAGE }, schema, { title: 'Spec' }, 'pdf', 'Spec');
    const html = renderDocumentPreviewHtml(ir, 'https://example.test');
    expect(html).toContain('<section class="sheet" aria-label="Page 1">');
    expect(html).toContain('<section class="sheet" aria-label="Page 2">');
    expect(html).not.toContain('data-path=');
    expect(countDocumentSheets(html)).toBe(2);
    expect(PREVIEW_FRAME_HEIGHT).toBe('calc(100vh - 220px)');
    expect(PREVIEW_FRAME_MIN_HEIGHT).toBe(520);
  });
});
