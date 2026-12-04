// Drag and drop for a tree of rows addressed by index paths ([2, 0] is the first child
// of the third top-level row). A row can be dropped before or after another row with the
// same parent, and with `across`, before or after a row in another list too (the field
// tree: into a group). Uses the browser's own drag and drop, so it works with a mouse;
// the "Place after" setting covers keyboards and touch.
import { useState, type DragEvent } from 'react';

type Path = number[];
type Side = 'before' | 'after';

const key = (p: Path) => p.join('.');
const sameParent = (a: Path, b: Path) => a.length === b.length && key(a.slice(0, -1)) === key(b.slice(0, -1));

// The `after` index (see placeAfter) for dropping on a row's top or bottom half.
export function dropAfter(over: number, side: Side): number {
  return side === 'before' ? over - 1 : over;
}

// Drops into another list: whether the dragged row may go into the list holding `over`
// (its parent path), and where it went.
export interface AcrossLists {
  allowed: (dragged: Path, parent: Path) => boolean;
  onMove: (dragged: Path, parent: Path, after: number) => void;
}

// onPlace gets the dragged row's path and the sibling index to place it after (-1: first).
export function useDragReorder(onPlace: (path: Path, after: number) => void, enabled: boolean, across?: AcrossLists) {
  const [dragged, setDragged] = useState<Path | null>(null);
  const [target, setTarget] = useState<{ path: Path; side: Side } | null>(null);

  const clear = () => { setDragged(null); setTarget(null); };
  const canDrop = (from: Path, over: Path) =>
    sameParent(from, over) || (!!across && key(over.slice(0, from.length)) !== key(from) && across.allowed(from, over.slice(0, -1)));

  // What starts a drag: the row itself (rowProps), or a grip inside it when the row holds
  // inputs whose text would otherwise be dragged. A grip's drag shows its whole row: the
  // nearest element marked data-drag-row.
  function handleProps(path: Path) {
    if (!enabled) return {};
    return {
      draggable: true,
      onDragStart: (e: DragEvent<HTMLElement>) => {
        e.stopPropagation();
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', '');   // Firefox only starts a drag with data
        const row = e.currentTarget.closest('[data-drag-row]');
        if (row && row !== e.currentTarget) e.dataTransfer.setDragImage(row, 16, 16);
        setDragged(path);
      },
      onDragEnd: clear,
    };
  }

  // Where a row can be dropped: the row element (not the element holding its children).
  function targetProps(path: Path) {
    if (!enabled) return {};
    return {
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!dragged || !canDrop(dragged, path)) {
          if (target) setTarget(null);
          return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const box = e.currentTarget.getBoundingClientRect();
        const side: Side = e.clientY < box.top + box.height / 2 ? 'before' : 'after';
        // Over a row inside another, the inner one takes it.
        e.stopPropagation();
        if (!target || key(target.path) !== key(path) || target.side !== side) setTarget({ path, side });
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        if (!dragged || !target || !canDrop(dragged, path)) return;
        e.preventDefault();
        e.stopPropagation();
        const after = dropAfter(path[path.length - 1]!, target.side);
        if (sameParent(dragged, path)) onPlace(dragged, after);
        else across!.onMove(dragged, path.slice(0, -1), after);
        clear();
      },
    };
  }

  // A row that is dragged by itself and dropped on.
  const rowProps = (path: Path) => ({ ...handleProps(path), ...targetProps(path) });

  // Where the drop line shows on this row, if anywhere. Nothing shows where dropping
  // wouldn't move the row.
  function dropSide(path: Path): Side | null {
    if (!dragged || !target || key(target.path) !== key(path)) return null;
    if (!sameParent(dragged, path)) return target.side;   // into another list: always a move
    const from = dragged[dragged.length - 1]!;
    const after = dropAfter(path[path.length - 1]!, target.side);
    return after === from || after === from - 1 ? null : target.side;
  }

  const isDragged = (path: Path) => dragged !== null && key(dragged) === key(path);

  return { rowProps, handleProps, targetProps, dropSide, isDragged };
}

// Styles for a draggable row: the drop line in the gap above or below it (`offset` px
// out from its edge: table rows have no gap, so they put it on the border), and the
// dragged row faded. The row needs no other `position`.
export function dragRowSx(side: Side | null, dragged: boolean, offset = 3) {
  return {
    position: 'relative' as const,
    ...(dragged && { opacity: 0.5 }),
    ...(side && {
      '&::after': {
        content: '""', position: 'absolute' as const, left: 0, right: 0, height: 2, borderRadius: 1, bgcolor: 'primary.main', pointerEvents: 'none',
        ...(side === 'before' ? { top: -offset } : { bottom: -offset }),
      },
    }),
  };
}