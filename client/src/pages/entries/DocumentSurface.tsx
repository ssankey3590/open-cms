import { useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import { isUnder } from '../../utils/entrySteps';
import { PREVIEW_FRAME_HEIGHT, PREVIEW_FRAME_MIN_HEIGHT } from '../../utils/previewSplit';

// A request to scroll to where a step starts: the entry paths it covers. Made once per `seq`.
export interface SurfaceJump { paths: string[]; seq: number }

const MARGIN = 12;   // px kept above a part scrolled to the top
const HEADING = /^H[1-6]$/;

// Where the part showing `el` starts, for scrolling to it: the block it's in (a child of its
// page sheet), moved up over the headings just above it that show nothing of another step
// (a field's name, a list's title); the sheet itself when that's what starts it.
function startOf(el: Element, paths: string[]): Element {
  let block = el;
  while (block.parentElement && !block.parentElement.classList.contains('sheet')) {
    if (block.parentElement === el.ownerDocument.body) return el;   // not on a sheet
    block = block.parentElement;
  }
  const ownHeading = (h: Element | null) => !!h && HEADING.test(h.tagName)
    && Array.from(h.querySelectorAll('[data-path]'), p => p.getAttribute('data-path')!).every(p => isUnder(p, paths));
  while (ownHeading(block.previousElementSibling)) block = block.previousElementSibling!;
  const before = block.previousElementSibling;
  return (!before || before.classList.contains('sheet-header')) && block.parentElement ? block.parentElement : block;
}

// The document view's page: renderHtml's edit mode HTML in a frame. The frame runs no
// scripts (sandbox without allow-scripts, and the HTML's CSP), but shares our origin so
// that we can listen to it: a click (or Enter) on a part marked with data-path selects
// that path. New HTML replaces the frame's body in place, so the page doesn't reload
// (or lose its scroll position) on every change. `jump` scrolls to where a step starts, and
// `onScrolledTo` reports the first part in sight as the page scrolls (the step being read).
export function DocumentSurface({ html, selected, onSelect, jump, onScrolledTo }: {
  html: string;
  selected: string | null;
  onSelect: (path: string) => void;
  jump?: SurfaceJump | null;
  onScrolledTo?: (path: string) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [first] = useState(html);   // the frame loads this; later HTML is swapped in
  const [loaded, setLoaded] = useState(false);
  const shown = useRef(first);      // the HTML in the frame
  const onSelectRef = useRef(onSelect);
  const onScrolledRef = useRef(onScrolledTo);
  useEffect(() => { onSelectRef.current = onSelect; onScrolledRef.current = onScrolledTo; });
  const jumped = useRef(0);   // the last jump's seq
  // Where a jump left the page: its own scroll event isn't reported, so the step jumped to
  // stays marked even when the page can't scroll that far (one near the end).
  const jumpedTo = useRef<number | null>(null);

  function attach() {
    const doc = frame.current?.contentDocument;
    if (!doc) return;
    const pick = (e: Event) => {
      const el = e.target instanceof doc.defaultView!.Element ? e.target.closest('[data-path]') : null;
      if (!el) return false;
      e.preventDefault();
      onSelectRef.current(el.getAttribute('data-path')!);
      return true;
    };
    doc.addEventListener('click', e => { if (!pick(e)) e.preventDefault(); });   // links in the page go nowhere
    doc.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') pick(e); });
    const win = doc.defaultView!;
    let queued = false;
    const report = () => {
      queued = false;
      if (jumpedTo.current !== null && Math.abs(win.scrollY - jumpedTo.current) < 2) return;
      jumpedTo.current = null;
      const parts = Array.from(doc.querySelectorAll('[data-path]'));
      // At the end, the last part: the steps there may never reach the top.
      const atEnd = win.scrollY > 0 && win.scrollY + win.innerHeight >= doc.documentElement.scrollHeight - 2;
      const part = atEnd ? parts[parts.length - 1] : parts.find(p => p.getBoundingClientRect().bottom > MARGIN * 2);
      if (part) onScrolledRef.current?.(part.getAttribute('data-path')!);
    };
    win.addEventListener('scroll', () => {
      if (!queued) { queued = true; requestAnimationFrame(report); }
    }, { passive: true });
    setLoaded(true);
  }

  useEffect(() => {
    const doc = frame.current?.contentDocument;
    if (!loaded || !doc || html === shown.current) return;
    shown.current = html;
    // Parsed inertly (nothing loads or runs), then moved into the frame.
    const next = new DOMParser().parseFromString(html, 'text/html');
    const style = doc.querySelector('style');
    const nextStyle = next.querySelector('style');
    if (style && nextStyle && style.textContent !== nextStyle.textContent) style.textContent = nextStyle.textContent;
    const focused = doc.activeElement?.getAttribute('data-path');
    doc.body.replaceChildren(...Array.from(next.body.childNodes, n => doc.importNode(n, true)));
    if (focused) doc.querySelector<HTMLElement>(`[data-path="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }, [html, loaded]);

  // A step's start, scrolled to the top (after the new HTML above is in). The frame is
  // brought into sight too, for narrow screens where the steps are listed above it.
  useEffect(() => {
    const doc = frame.current?.contentDocument;
    if (!loaded || !doc || !jump || jump.seq === jumped.current) return;
    jumped.current = jump.seq;
    const first = Array.from(doc.querySelectorAll('[data-path]')).find(el => isUnder(el.getAttribute('data-path')!, jump.paths));
    if (!first) return;
    const win = doc.defaultView!;
    win.scrollTo({ top: Math.max(0, startOf(first, jump.paths).getBoundingClientRect().top + win.scrollY - MARGIN), behavior: 'instant' });
    jumpedTo.current = win.scrollY;
    frame.current!.scrollIntoView({ block: 'nearest' });
  }, [jump, html, loaded]);

  // The selected parts are outlined, and scrolled to when they're out of sight.
  useEffect(() => {
    const doc = frame.current?.contentDocument;
    if (!loaded || !doc) return;
    doc.querySelectorAll('.selected').forEach(el => el.classList.remove('selected'));
    if (!selected) return;
    const els = doc.querySelectorAll(`[data-path="${CSS.escape(selected)}"]`);
    els.forEach(el => el.classList.add('selected'));
    els[0]?.scrollIntoView({ block: 'nearest' });
  }, [selected, html, loaded]);

  // Pages narrower than the frame stay full size; wider ones are scaled down to fit.
  useEffect(() => {
    const el = frame.current;
    if (!loaded || !el) return;
    const fit = () => {
      const root = el.contentDocument?.documentElement;
      if (root) root.style.zoom = String(Math.min(1, el.clientWidth / 860));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [loaded]);

  return (
    <Box
      component="iframe"
      ref={frame}
      title="Document editor"
      // No allow-scripts: nothing in the page runs. allow-same-origin lets this page listen to it.
      sandbox="allow-same-origin"
      srcDoc={first}
      onLoad={attach}
      sx={{ display: 'block', width: '100%', height: PREVIEW_FRAME_HEIGHT, minHeight: PREVIEW_FRAME_MIN_HEIGHT, border: 1, borderColor: 'divider', borderRadius: 1, bgcolor: 'grey.200' }}
    />
  );
}