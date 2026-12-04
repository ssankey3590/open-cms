// Moves one item of a list to just after another, as the "Place after" setting and drag
// and drop do. `after` is the index (in the list as it is now) of the item to place it
// after; -1 puts it first. Returns the list (the same one when nothing moves) and the
// item's new index.
export function placeAfter<T>(list: T[], from: number, after: number): { list: T[]; index: number } {
  const noMove = from < 0 || from >= list.length || after < -1 || after >= list.length || after === from || after === from - 1;
  if (noMove) return { list, index: from };
  const copy = [...list];
  const [item] = copy.splice(from, 1);
  const index = after < from ? after + 1 : after;
  copy.splice(index, 0, item!);
  return { list: copy, index };
}