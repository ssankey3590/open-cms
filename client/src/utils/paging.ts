// Paging for lists loaded a page at a time (the entries list, the file library).

// The offset to show once the list's total is known: past the end (rows deleted, here or by
// someone else), the last page that has rows.
export function pageOffset(offset: number, limit: number, total: number): number {
  if (offset < total) return offset;
  return Math.max(0, Math.floor((total - 1) / limit) * limit);
}

// "26–50 of 120": the rows the page shows.
export function pageRange(offset: number, limit: number, total: number): string {
  return `${offset + 1}–${Math.min(offset + limit, total)} of ${total}`;
}
