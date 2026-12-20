// Asset folders (docs/design.md §7 "Folders"): a project's files can be sorted into
// nested folders up to FOLDER_MAX_DEPTH levels deep. A file is in one folder or in none
// ("No folder"). Sibling folder names are unique within their parent regardless of case;
// only empty folders (no live files and no child folders) can be deleted.

export const ASSET_FOLDER_LIMITS = {
  maxName: 100,
  maxFolders: 200,
} as const;

export const FOLDER_MAX_DEPTH = 5;

export interface FolderNode {
  id: string;
  name: string;
  parentId: string | null;
}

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

// Ancestor-to-self path of `id`, guarded against cycles.
export function folderPath<T extends FolderNode>(id: string, folders: readonly T[]): T[] {
  const byId = new Map(folders.map(f => [f.id, f]));
  const chain: T[] = [];
  const visited = new Set<string>();
  let cur = byId.get(id);
  while (cur && !visited.has(cur.id)) {
    visited.add(cur.id);
    chain.push(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return chain.reverse();
}

// 1-based depth (root folder = 1, child = 2, …).
export function folderDepth(id: string, folders: readonly FolderNode[]): number {
  return folderPath(id, folders).length;
}

// Every descendant folder id under `id` (excluding `id` itself), guarded against cycles.
export function folderDescendants(id: string, folders: readonly FolderNode[]): Set<string> {
  const children = new Map<string, string[]>();
  for (const f of folders) {
    if (!f.parentId) continue;
    const list = children.get(f.parentId);
    if (list) list.push(f.id);
    else children.set(f.parentId, [f.id]);
  }
  const out = new Set<string>();
  const queue = [...(children.get(id) ?? [])];
  while (queue.length) {
    const next = queue.shift()!;
    if (next === id || out.has(next)) continue;
    out.add(next);
    const kids = children.get(next);
    if (kids) queue.push(...kids);
  }
  return out;
}

// Flattens a folder list into tree order (siblings sorted by folderNameKey), attaching
// 0-based `depth` for indentation and a human-readable `path` ("Brand / Logos").
export function orderFoldersTree<T extends FolderNode>(folders: readonly T[]): (T & { depth: number; path: string })[] {
  const byId = new Map(folders.map(f => [f.id, f]));
  const byParent = new Map<string | null, T[]>();
  for (const f of folders) {
    const parent = f.parentId && byId.has(f.parentId) ? f.parentId : null;
    const list = byParent.get(parent);
    if (list) list.push(f);
    else byParent.set(parent, [f]);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => folderNameKey(a.name).localeCompare(folderNameKey(b.name)));
  }
  const out: (T & { depth: number; path: string })[] = [];
  const visited = new Set<string>();
  const visit = (parentId: string | null, depth: number, prefix: string[]) => {
    for (const f of byParent.get(parentId) ?? []) {
      if (visited.has(f.id)) continue;
      visited.add(f.id);
      const trail = [...prefix, f.name];
      out.push({ ...f, depth, path: trail.join(' / ') });
      visit(f.id, depth + 1, trail);
    }
  };
  visit(null, 0, []);
  return out;
}
