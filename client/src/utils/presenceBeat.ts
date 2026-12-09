// The entry editor's heartbeat (docs/design.md §4 "Edit presence"), framework-free so it's
// tested on its own: says the entry is open at once and every `intervalMs`, whether you're
// editing (a change in the last `editingIdleMs`), and passes on who else is there. One
// request at a time; a failed one is just skipped. Starting to edit is sent at once, so
// others see it before your first save.
import { PRESENCE_LIMITS, isEditing, type PresencePerson } from '@opencms/shared';

export interface PresenceBeatOptions {
  send: (editing: boolean) => Promise<PresencePerson[]>;
  leave: () => void;
  onPeople: (people: PresencePerson[]) => void;
  intervalMs?: number;
  editingIdleMs?: number;
}

export class PresenceBeat {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastEditAt: number | null = null;
  private sending = false;
  private again = false;
  private disposed = false;
  private readonly options: PresenceBeatOptions;
  private readonly intervalMs: number;
  private readonly idleMs: number;

  constructor(options: PresenceBeatOptions) {
    this.options = options;
    this.intervalMs = options.intervalMs ?? PRESENCE_LIMITS.heartbeatMs;
    this.idleMs = options.editingIdleMs ?? PRESENCE_LIMITS.editingIdleMs;
  }

  get editing(): boolean {
    return isEditing(this.lastEditAt, Date.now(), this.idleMs);
  }

  start(): void {
    void this.beat();
  }

  // You changed something.
  edited(): void {
    const was = this.editing;
    this.lastEditAt = Date.now();
    if (!was) void this.beat();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    clearTimeout(this.timer);
    this.options.leave();
  }

  private async beat(): Promise<void> {
    if (this.disposed) return;
    if (this.sending) { this.again = true; return; }
    clearTimeout(this.timer);
    this.sending = true;
    const editing = this.editing;
    try {
      const people = await this.options.send(editing);
      if (!this.disposed) this.options.onPeople(people);
    } catch {
      // Offline or signed out: the next beat tries again.
    } finally {
      this.sending = false;
    }
    if (this.disposed) return;
    if (this.again) { this.again = false; void this.beat(); return; }
    // The next beat; sooner when editing ends before it, so others see you stop.
    const untilIdle = editing && this.lastEditAt !== null ? this.lastEditAt + this.idleMs - Date.now() : Infinity;
    this.timer = setTimeout(() => void this.beat(), Math.max(0, Math.min(this.intervalMs, untilIdle)));
  }
}
