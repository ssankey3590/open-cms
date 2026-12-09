// What has to happen while you're still signed in, just before you sign out: the entry editor
// says it's leaving the entry (docs/design.md §4 "Edit presence"), which it can't do once the
// session has ended. Signing out waits for these, and goes ahead even if one fails.
type Task = () => Promise<unknown>;

const tasks = new Set<Task>();

// Registers a task; returns a function that unregisters it.
export function beforeSignOut(task: Task): () => void {
  tasks.add(task);
  return () => { tasks.delete(task); };
}

export async function runBeforeSignOut(): Promise<void> {
  await Promise.allSettled([...tasks].map(task => task()));
}
