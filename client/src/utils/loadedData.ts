// What a page may show of the data loaded for an address (useApi). Framework-free: BDD imports it.
export interface Loaded<T> { path: string | null; data: T | null }

// By default the previous address's data stays while the next loads (lists keep their rows while
// a filter changes). Pages that edit one record pass onlyThisPath: another record's data is never
// shown under this one's address, so nothing typed can save to it.
export function shownData<T>(loaded: Loaded<T>, path: string | null, { onlyThisPath = false } = {}): T | null {
  return onlyThisPath && loaded.path !== path ? null : loaded.data;
}
