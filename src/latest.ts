// UI-31: only the newest value counts. One job runs at a time; while it runs,
// newer requests replace each other, and only the newest is started next. A
// result whose request a later change has made stale is dropped, not shown.
//
// Two kinds of request. A request that supersedes (a build, or the preview
// after a slider is let go) makes every earlier one stale. A request that does
// not (the coarse previews while a slider moves) leaves the running one to be
// shown when it ends, so the preview follows the slider; letting go, typing or
// any other change then calls invalidate(), which makes them all stale.

export class LatestOnly<T> {
  private nextId = 1;
  /** Results of requests numbered below this are stale. */
  private staleBefore = 1;
  private busy = false;
  private wanted: { id: number; job: T } | null = null;

  constructor(private readonly start: (id: number, job: T) => void) {}

  /** A change was made: every request before it is stale, and a request not yet started is dropped. */
  invalidate(): void {
    this.staleBefore = this.nextId;
    this.wanted = null;
  }

  /** Asks for a job; it starts now if nothing is running, else after the running one, unless a newer request replaces it. */
  submit(job: T, supersede = true): number {
    const id = this.nextId++;
    if (supersede) this.staleBefore = id;
    this.wanted = { id, job };
    this.pump();
    return id;
  }

  /** Whether a result with this id may still be shown. */
  isCurrent(id: number): boolean {
    return id >= this.staleBefore;
  }

  /** The job with this id ended. Returns whether its result may be shown; the next wanted job starts. */
  finished(id: number): boolean {
    this.busy = false;
    const current = this.isCurrent(id);
    this.pump();
    return current;
  }

  /** Nothing running and nothing waiting. */
  get idle(): boolean {
    return !this.busy && this.wanted === null;
  }

  /** Forgets a job that will never report back (its worker was replaced). */
  reset(): void {
    this.busy = false;
    this.wanted = null;
    this.staleBefore = this.nextId;
  }

  private pump(): void {
    if (this.busy || !this.wanted) return;
    const { id, job } = this.wanted;
    this.wanted = null;
    this.busy = true;
    this.start(id, job);
  }
}
