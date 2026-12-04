// Debounced saving of a form value, one request at a time. Framework-free so it can
// be tested on its own; the entry editor drives it from React.
//
// - update(value) after every change: saves `delayMs` after the last one.
// - Changes made while a save is in flight are saved when it finishes.
// - A value that canSave() rejects (fails local validation) isn't sent.
// - A conflict (someone else saved first) stops autosaving for good; any other
//   error stops it until the next change or flush().

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'invalid' | 'error' | 'conflict';

export interface AutosaverOptions<T> {
  save: (value: T) => Promise<void>;
  delayMs: number;
  canSave?: (value: T) => boolean;
  isConflict?: (err: unknown) => boolean;
  onStatus?: (status: SaveStatus, error?: unknown) => void;
}

export class Autosaver<T> {
  private latest: T;
  private savedJson: string;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inFlight: Promise<void> | null = null;
  private stopped = false;
  private readonly opts: AutosaverOptions<T>;
  status: SaveStatus = 'saved';

  constructor(initial: T, opts: AutosaverOptions<T>) {
    this.opts = opts;
    this.latest = initial;
    this.savedJson = JSON.stringify(initial);
  }

  get isSaved(): boolean {
    return JSON.stringify(this.latest) === this.savedJson;
  }

  update(value: T): void {
    this.latest = value;
    if (this.stopped) return;
    clearTimeout(this.timer);
    if (this.isSaved) {
      if (!this.inFlight) this.setStatus('saved');
      return;
    }
    if (!this.valid()) return this.setStatus('invalid');
    if (!this.inFlight) this.setStatus('pending');
    this.timer = setTimeout(() => void this.run(), this.opts.delayMs);
  }

  // Saves now and waits until everything is saved. Resolves to false if it couldn't be
  // (invalid, failed or conflicting).
  async flush(): Promise<boolean> {
    while (!this.stopped && !this.isSaved) {
      if (!(await this.run())) return false;
    }
    if (this.inFlight) await this.inFlight;
    return !this.stopped && this.isSaved;
  }

  // Treats `value` as saved (e.g. after loading a new version) without saving it.
  reset(value: T): void {
    clearTimeout(this.timer);
    this.latest = value;
    this.savedJson = JSON.stringify(value);
    this.stopped = false;
    this.setStatus('saved');
  }

  // Stops the timer; a pending change is saved in the background.
  dispose(): void {
    clearTimeout(this.timer);
    if (!this.stopped && !this.isSaved && this.valid()) void this.run();
  }

  // One save of the latest value. Resolves to false when it failed or was refused.
  private async run(): Promise<boolean> {
    clearTimeout(this.timer);
    while (this.inFlight) await this.inFlight;
    if (this.stopped) return false;
    if (this.isSaved) {
      this.setStatus('saved');
      return true;
    }
    if (!this.valid()) {
      this.setStatus('invalid');
      return false;
    }

    const value = this.latest;
    const json = JSON.stringify(value);
    let failure: { error: unknown } | null = null;
    this.setStatus('saving');
    this.inFlight = this.opts.save(value).then(
      () => { this.savedJson = json; },
      error => { failure = { error }; },
    );
    await this.inFlight;
    this.inFlight = null;

    if (failure) {
      const { error } = failure;
      if (this.opts.isConflict?.(error)) this.stopped = true;
      this.setStatus(this.stopped ? 'conflict' : 'error', error);
      return false;
    }
    if (this.isSaved) {
      this.setStatus('saved');
    } else {
      // Changed while saving: save again after the usual pause.
      this.update(this.latest);
    }
    return true;
  }

  private valid(): boolean {
    return this.opts.canSave?.(this.latest) ?? true;
  }

  private setStatus(status: SaveStatus, error?: unknown) {
    this.status = status;
    this.opts.onStatus?.(status, error);
  }
}