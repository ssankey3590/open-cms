// Asset folders (docs/design.md §7 "Folders"): a project's files can be sorted into
// folders, one level deep. A file is in one folder or in none ("No folder"). Names are
// unique in a project regardless of case; only empty folders can be deleted.

export const ASSET_FOLDER_LIMITS = {
  maxName: 100,
  maxFolders: 200,
} as const;

// What's wrong with a folder name, or null when it's fine.
export function folderNameProblem(name: string): string | null {
  const n = name.trim();
  if (!n) return 'Give the folder a name';
  if (n.length > ASSET_FOLDER_LIMITS.maxName) return `Folder names are at most ${ASSET_FOLDER_LIMITS.maxName} characters`;
  if (/[/\\]/.test(n)) return 'Folder names can’t contain / or \\';
  // eslint-disable-next-line no-control-regex -- control characters are what this refuses
  if (/[\u0000-\u001f\u007f]/.test(n)) return 'Folder names can’t contain control characters';
  return null;
}

// The form two names are compared in: "Logos" and " logos " are the same folder.
export function folderNameKey(name: string): string {
  return name.trim().normalize('NFC').toLowerCase();
}
