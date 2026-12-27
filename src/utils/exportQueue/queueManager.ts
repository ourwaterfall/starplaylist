/**
 * The export queue's engine: holds the queue state, persists every change, and runs one job at a
 * time through an injected executor (the real one renders with exportLyricVideo; tests use fakes).
 * No React and no DOM here, so the queue keeps working whatever screen is open, and the logic is
 * unit-tested.
 *
 * One job at a time on purpose: phones have one or two hardware H.264 encoder sessions and little
 * memory, so two parallel renders are slower overall and can crash the GPU process.
 */
import {
  addJobs,
  applyProgress,
  blobKeysInUse,
  clearFinished,
  EMPTY_QUEUE,
  getJob,
  isActiveStatus,
  isPendingStatus,
  loadState,
  markCancelled,
  markDone,
  markDownloaded,
  markFailed,
  markStarted,
  mergeNewJobs,
  moveJob,
  nextRunnable,
  removeJob,
  resumeAfterReload,
  retryJob,
  snapshotProject,
  type ExportJob,
  type JobInputs,
  type JobResultMeta,
  type NewJobInput,
  type ProgressUpdate,
  type QueueState,
} from './queueModel';
import { blobFingerprint, outputKeyFor, type QueueStorage } from './queueStore';

export interface ExecutorContext {
  signal: AbortSignal;
  onProgress(p: ProgressUpdate): void;
  getBlob(key: string): Promise<Blob | null>;
}

export type JobExecutor = (job: ExportJob, ctx: ExecutorContext) => Promise<{ blob: Blob; meta: JobResultMeta }>;

export type QueueCommand =
  | { name: 'cancel'; id: string }
  | { name: 'retry'; id: string }
  | { name: 'remove'; id: string }
  | { name: 'move'; id: string; dir: -1 | 1 }
  | { name: 'clearFinished' }
  | { name: 'markDownloaded'; id: string };

export interface ManagerHooks {
  /** A job reached done / failed / cancelled. */
  onJobFinished?(job: ExportJob): void;
  /** Something other tabs should re-read from storage was saved. */
  onPersisted?(kind: 'changed' | 'added'): void;
  /** Live progress (not persisted) other tabs may want to mirror. */
  onProgress?(id: string, p: ProgressUpdate): void;
  /** Whether a job is rendering right now (wake lock, leave-page warning). */
  onBusyChange?(busy: boolean): void;
  /** Called instead of acting when this tab does not run the queue (another tab does). */
  forward?(cmd: QueueCommand): void;
  log?(msg: string, err?: unknown): void;
}

export interface EnqueueItem extends Omit<NewJobInput, 'inputs'> {
  blobs: {
    media?: Blob | null;
    backdropVideo?: Blob | null;
    photos?: Record<string, Blob>;
    bgMedia?: Record<string, Blob>;
  };
}

export class ExportQueueManager {
  private state: QueueState = EMPTY_QUEUE;
  private listeners = new Set<() => void>();
  private owner = false;
  private loop: Promise<void> | null = null;
  private current: { id: string; controller: AbortController } | null = null;
  /** Finished files the store refused (quota): kept for this session only. */
  private memOutputs = new Map<string, Blob>();
  private busy = false;
  private persistChain: Promise<unknown> = Promise.resolve();

  constructor(
    private storage: QueueStorage,
    private executor: JobExecutor,
    private hooks: ManagerHooks = {},
    private now: () => number = () => Date.now()
  ) {}

  // ----- observing -----

  getState(): QueueState {
    return this.state;
  }

  isOwner(): boolean {
    return this.owner;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(next: QueueState) {
    if (next === this.state) return;
    this.state = next;
    for (const l of this.listeners) {
      try {
        l();
      } catch (e) {
        this.hooks.log?.('listener failed', e);
      }
    }
  }

  /** Resolves when the queue has nothing left to run (tests, and "wait for idle"). */
  async idle(): Promise<void> {
    while (this.loop) await this.loop;
    await this.persistChain;
  }

  // ----- lifecycle -----

  /** Reads the stored queue. Non-owners only display it; call becomeOwner() to run it. */
  async load(): Promise<void> {
    const raw = await this.storage.loadJobs().catch((e) => {
      this.hooks.log?.('could not read the export queue', e);
      return [] as unknown[];
    });
    const loaded = loadState(raw);
    // keep the live progress of jobs this tab is running
    if (this.owner) this.set(mergeNewJobs(this.state, loaded.jobs));
    else this.set(loaded);
  }

  /**
   * This tab now runs the queue: re-read storage (the previous runner may have died mid-job), put
   * interrupted jobs back in line, tidy unused files and start working.
   */
  async becomeOwner(): Promise<string[]> {
    this.owner = true;
    // Read only after saves already on their way (a job added while this tab was starting up).
    await this.persistChain;
    const raw = await this.storage.loadJobs().catch(() => [] as unknown[]);
    const resumed = resumeAfterReload(loadState(raw));
    // Jobs this tab added while the stored queue was being read are kept (and the one it may already
    // be rendering keeps its live state): replacing the state with the stored copy alone made a
    // just-tapped "Export now" vanish, so it never rendered and never showed.
    const runningId = this.current?.id ?? null;
    const live = runningId ? getJob(this.state, runningId) : undefined;
    const resumedIds = resumed.resumedIds.filter((id) => id !== runningId);
    const storedJobs = resumed.state.jobs.map((j) => (live && j.id === live.id ? live : j));
    const state = mergeNewJobs({ jobs: storedJobs }, this.state.jobs);
    this.set(state);
    if (resumedIds.length) await this.persist(state.jobs.filter((j) => resumedIds.includes(j.id)));
    this.kick();
    // tidy files left by deleted jobs a little later (not while the app is starting up)
    const t = setTimeout(() => void this.tidy(), 20_000) as unknown as { unref?: () => void };
    t.unref?.();
    return resumedIds;
  }

  /**
   * Another tab took over running the queue (this one was frozen / unresponsive and its runner lock
   * was taken): stop the job in hand without saving anything about it, and become a viewer. The new
   * runner restarts that job from its stored copy.
   */
  resign(): void {
    if (!this.owner) return;
    this.owner = false;
    if (this.current) this.current.controller.abort();
  }

  /** Another tab saved something: owners pick up added jobs, viewers re-read everything. */
  async onRemoteChange(kind: 'changed' | 'added'): Promise<void> {
    if (this.owner && kind !== 'added') return;
    await this.load();
    if (this.owner) this.kick();
  }

  /** Live progress from the tab that runs the queue (display only). */
  onRemoteProgress(id: string, p: ProgressUpdate): void {
    if (this.owner) return;
    const j = getJob(this.state, id);
    if (!j) return;
    const asActive = isActiveStatus(j.status) ? this.state : { jobs: this.state.jobs.map((x) => (x.id === id ? { ...x, status: 'rendering' as const } : x)) };
    this.set(applyProgress(asActive, id, p));
  }

  // ----- adding -----

  /**
   * Freezes each item (deep copy of the project) and copies its input files into the queue store
   * (once per distinct file), then adds the jobs. `front` = render next, after the current one.
   */
  async enqueue(items: EnqueueItem[], opts: { front?: boolean } = {}): Promise<ExportJob[]> {
    if (!items.length) return [];
    // Freeze the projects first, before any await: an edit made while files are copied must not leak in.
    const frozen = items.map((item) => snapshotProject(item.snapshot));
    const keyByBlob = new Map<Blob, string>();
    const store = async (blob: Blob | null | undefined): Promise<string | null> => {
      if (!blob || blob.size === 0) return null;
      const known = keyByBlob.get(blob);
      if (known) return known;
      const key = await blobFingerprint(blob);
      keyByBlob.set(blob, key);
      if (!(await this.storage.hasBlob(key).catch(() => false))) await this.storage.putBlob(key, blob);
      return key;
    };
    const inputs: NewJobInput[] = [];
    await this.serial(async () => {
    for (const [idx, item] of items.entries()) {
      const photoKeys: Record<string, string> = {};
      for (const [id, b] of Object.entries(item.blobs.photos ?? {})) {
        const k = await store(b);
        if (k) photoKeys[id] = k;
      }
      const bgMediaKeys: Record<string, string> = {};
      for (const [id, b] of Object.entries(item.blobs.bgMedia ?? {})) {
        const k = await store(b);
        if (k) bgMediaKeys[id] = k;
      }
      const ins: JobInputs = {
        mediaKey: await store(item.blobs.media),
        backdropVideoKey: await store(item.blobs.backdropVideo),
        photoKeys,
        bgMediaKeys,
      };
      inputs.push({ snapshot: frozen[idx], settings: item.settings, inputs: ins, styleLabel: item.styleLabel, nameWithStyle: item.nameWithStyle, thumbnail: item.thumbnail });
    }
    });
    // Another tab may have added jobs meanwhile: order against what is stored, not only what we show.
    if (!this.owner) await this.load();
    const { state, added } = addJobs(this.state, inputs, this.now(), opts);
    this.set(state);
    await this.persist(added);
    this.hooks.onPersisted?.('added');
    this.kick();
    return added;
  }

  // ----- commands -----

  run(cmd: QueueCommand): void {
    if (!this.owner && this.hooks.forward) {
      this.hooks.forward(cmd);
      return;
    }
    switch (cmd.name) {
      case 'cancel':
        return this.cancel(cmd.id);
      case 'retry':
        return this.retry(cmd.id);
      case 'remove':
        return this.remove(cmd.id);
      case 'move':
        return this.move(cmd.id, cmd.dir);
      case 'clearFinished':
        return this.clearFinished();
      case 'markDownloaded':
        return this.markDownloaded(cmd.id);
    }
  }

  cancel(id: string): void {
    const j = getJob(this.state, id);
    if (!j || !isPendingStatus(j.status)) return;
    const next = markCancelled(this.state, id, this.now());
    this.set(next);
    void this.persist([getJob(next, id)!]);
    if (this.current?.id === id) this.current.controller.abort();
    else this.hooks.onJobFinished?.(getJob(next, id)!);
  }

  retry(id: string): void {
    const before = getJob(this.state, id);
    const next = retryJob(this.state, id);
    if (next === this.state) return;
    this.set(next);
    if (before?.outputKey) void this.dropBlobs([before.outputKey]);
    this.memOutputs.delete(id);
    void this.persist([getJob(next, id)!]);
    this.kick();
  }

  remove(id: string): void {
    const j = getJob(this.state, id);
    if (!j) return;
    if (this.current?.id === id) this.current.controller.abort();
    this.set(removeJob(this.state, id));
    this.memOutputs.delete(id);
    void this.enqueuePersist(async () => {
      await this.storage.deleteJob(id);
      await this.dropUnusedOf([j]);
    });
  }

  move(id: string, dir: -1 | 1): void {
    const next = moveJob(this.state, id, dir);
    if (next === this.state) return;
    const changed = next.jobs.filter((j) => getJob(this.state, j.id)?.order !== j.order);
    this.set(next);
    void this.persist(changed);
  }

  clearFinished(): void {
    const removedJobs = this.state.jobs.filter((j) => j.status === 'done' || j.status === 'failed' || j.status === 'cancelled');
    const { state, removed } = clearFinished(this.state);
    if (!removed.length) return;
    this.set(state);
    for (const id of removed) this.memOutputs.delete(id);
    void this.enqueuePersist(async () => {
      for (const id of removed) await this.storage.deleteJob(id);
      await this.dropUnusedOf(removedJobs);
    });
  }

  markDownloaded(id: string): void {
    const next = markDownloaded(this.state, id);
    if (next === this.state) return;
    this.set(next);
    void this.persist([getJob(next, id)!]);
  }

  /** Puts a recovered input file back under its key (a song found again after the queue lost it). */
  async restoreInput(key: string, blob: Blob): Promise<void> {
    await this.storage.putBlob(key, blob).catch((e) => this.hooks.log?.('could not keep the recovered file', e));
  }

  /** The finished video (read from disk-backed storage; never kept in the page's memory). */
  async getOutput(id: string): Promise<Blob | null> {
    const mem = this.memOutputs.get(id);
    if (mem) return mem;
    const j = getJob(this.state, id);
    if (!j?.outputKey) return null;
    const b = await this.storage.getBlob(j.outputKey).catch(() => null);
    return b && j.result?.mimeType && b.type !== j.result.mimeType ? b.slice(0, b.size, j.result.mimeType) : b;
  }

  // ----- running -----

  private kick() {
    if (!this.owner || this.loop) return;
    if (!nextRunnable(this.state)) return;
    this.loop = (async () => {
      this.setBusy(true);
      try {
        for (;;) {
          if (!this.owner) break;
          const job = nextRunnable(this.state);
          if (!job) break;
          await this.runOne(job.id);
        }
      } finally {
        this.setBusy(false);
      }
    })().finally(() => {
      this.loop = null;
      // something added while the loop was finishing
      if (nextRunnable(this.state)) this.kick();
    });
  }

  private setBusy(b: boolean) {
    if (this.busy === b) return;
    this.busy = b;
    this.hooks.onBusyChange?.(b);
  }

  private async runOne(id: string): Promise<void> {
    const started = markStarted(this.state, id, this.now());
    if (started === this.state) return;
    this.set(started);
    await this.persist([getJob(started, id)!]);
    const controller = new AbortController();
    this.current = { id, controller };
    const job = getJob(this.state, id)!;
    try {
      const { blob, meta } = await this.executor(job, {
        signal: controller.signal,
        onProgress: (p) => {
          if (controller.signal.aborted) return;
          this.set(applyProgress(this.state, id, p));
          this.hooks.onProgress?.(id, p);
        },
        getBlob: (key) => this.storage.getBlob(key).catch(() => null),
      });
      if (!this.owner) return; // another tab runs the queue now
      if (controller.signal.aborted || !getJob(this.state, id) || !isActiveStatus(getJob(this.state, id)!.status)) return;
      let outputKey: string | null = outputKeyFor(id);
      try {
        await this.storage.putBlob(outputKey, blob);
      } catch (e) {
        this.hooks.log?.('finished video could not be stored (storage full?); kept for this session', e);
        outputKey = null;
        this.memOutputs.set(id, blob);
      }
      const done = markDone(this.state, id, { ...meta, sizeBytes: blob.size }, outputKey, this.now());
      this.set(done);
      await this.persist([getJob(done, id)!]);
      this.hooks.onJobFinished?.(getJob(done, id)!);
    } catch (err) {
      if (!this.owner) return; // resigned: the new runner restarts this job
      const cur = getJob(this.state, id);
      if (!cur) return; // removed while running
      if (controller.signal.aborted || (err as Error)?.name === 'AbortError') {
        // cancel() already marked it; a stray abort (no cancel) counts as cancelled too
        if (isActiveStatus(cur.status)) {
          const c = markCancelled(this.state, id, this.now());
          this.set(c);
          await this.persist([getJob(c, id)!]);
        }
        this.hooks.onJobFinished?.(getJob(this.state, id)!);
        return;
      }
      this.hooks.log?.('export job failed', err);
      const msg = err instanceof Error && err.message ? err.message : 'Export failed.';
      const f = markFailed(this.state, id, msg, this.now());
      this.set(f);
      await this.persist([getJob(f, id)!]);
      this.hooks.onJobFinished?.(getJob(f, id)!);
    } finally {
      if (this.current?.id === id) this.current = null;
    }
  }

  // ----- persistence -----

  /** Runs storage work one piece at a time (so a tidy-up can never delete a file being added). */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.persistChain.then(fn);
    this.persistChain = p.catch(() => undefined);
    return p;
  }

  private enqueuePersist(fn: () => Promise<void>): Promise<void> {
    return this.serial(fn).catch((e) => this.hooks.log?.('export queue save failed', e));
  }

  private persist(jobs: ExportJob[]): Promise<void> {
    const list = jobs.filter(Boolean);
    if (!list.length) return Promise.resolve();
    return this.enqueuePersist(async () => {
      // never write back a job that was removed meanwhile
      const live = list.filter((j) => getJob(this.state, j.id)).map((j) => getJob(this.state, j.id)!);
      await this.storage.putJobs(live);
      this.hooks.onPersisted?.('changed');
    });
  }

  /** Deletes the files of removed jobs that no remaining job uses. */
  private async dropUnusedOf(removed: ExportJob[]) {
    const inUse = blobKeysInUse(this.state.jobs);
    const keys = new Set<string>();
    for (const k of blobKeysInUse(removed)) if (!inUse.has(k)) keys.add(k);
    await this.dropBlobs(Array.from(keys));
  }

  private async dropBlobs(keys: string[]) {
    for (const k of keys) await this.storage.deleteBlob(k).catch(() => undefined);
  }

  /** Files left behind by jobs that no longer exist (e.g. the tab closed mid-delete). */
  async tidy(): Promise<void> {
    await this.enqueuePersist(async () => {
      const inUse = blobKeysInUse(this.state.jobs);
      const all = await this.storage.listBlobKeys();
      await this.dropBlobs(all.filter((k) => !inUse.has(k)));
    });
  }
}
