import { plural } from './plural';

// The Trash lists only its most recently deleted entries (`shown` of `total`), but Empty trash
// deletes all of them, so it asks about all of them.
export function emptyTrashQuestion(total: number): string {
  return `Delete all ${plural(total, 'entry', 'entries')} in the Trash forever, with their history? This can't be undone.`;
}

// The Trash table's header checkbox selects only the entries shown.
export function selectAllLabel(shown: number, total: number): string {
  return shown < total ? `Select the ${shown} entries shown` : 'Select every entry in the Trash';
}
