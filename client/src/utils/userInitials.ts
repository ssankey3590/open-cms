// Derives 1–2 uppercase initials from a person's display name (or email fallback) for avatars.
export function userInitials(name?: string | null, email?: string | null): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0]!}${parts[parts.length - 1]![0]!}`.toUpperCase();
  }
  if (parts.length === 1) {
    return parts[0]!.slice(0, 2).toUpperCase();
  }
  const local = (email ?? '').trim().split('@')[0] ?? '';
  return local ? local.slice(0, 2).toUpperCase() : '?';
}
