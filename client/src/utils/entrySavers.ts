import type { SaveStatus } from './autosaver';

// The entry editor saves through two autosavers: the entry's own fields (the default
// language) and, while one is open, a translation's. Only one is shown at a time (its
// status next to the title, Try again), but leaving the page, a conflict, and anything
// that uses the saved entry (publishing, moving it to a stage, exporting) cover both.
// Framework-free, like the autosaver, so it's specified on its own.

export interface Saver { flush(): Promise<boolean> }

// The two statuses; translation is null while no translation is open.
export interface SaveStatuses { main: SaveStatus; translation: SaveStatus | null }

export class EntrySavers {
  main: Saver | null = null;
  translation: Saver | null = null;

  // Saves every pending change, the entry's then the translation's. False if one couldn't be.
  async saveAll(): Promise<boolean> {
    for (const saver of [this.main, this.translation]) {
      if (saver && !(await saver.flush())) return false;
    }
    return true;
  }

  // Try again: the shown one, the translation's while one is open.
  retry(translating: boolean): Promise<boolean> {
    return (translating ? this.translation : this.main)?.flush() ?? Promise.resolve(true);
  }
}

export const shownStatus = (s: SaveStatuses): SaveStatus => s.translation ?? s.main;

export const hasUnsavedChanges = (s: SaveStatuses): boolean => s.main !== 'saved' || (s.translation ?? 'saved') !== 'saved';

export const hasConflict = (s: SaveStatuses): boolean => s.main === 'conflict' || s.translation === 'conflict';
