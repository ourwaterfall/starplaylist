/**
 * Batch upload queue: the engine (Dec 2026). See queueModel.ts for the rules.
 *
 * - Runs up to `settings.concurrency` items at once, in queue order.
 * - A failed try is retried automatically after an exponential backoff (up to `maxAttempts`),
 *   then the item waits as 'failed' with its error until "Retry". A rate-limit failure also holds
 *   back new starts for its backoff, so a busy provider isn't hammered by the other items.
 * - Pause / resume / cancel / remove / retry now / reorder per item, and pause all / resume all /
 *   cancel all. Pausing or cancelling an item the AI is working on stops that work; resuming
 *   starts the item again from the beginning.
 * - Every change is saved (`persist`), and the picked files are kept (`files`) until the item is
 *   done, so the queue carries on after a reload.
 *
 * The runner, timers, clock, randomness and storage are injected, so tests drive it with fakes.
 */
import {
  backoffDelayMs,
  defaultItemOptions,
  errorMessage,
  isPermanentError,
  isRateLimitError,
  isRunning,
  AUTO_RESUME_MS,
  MAX_AUTO_RESUMES,
  MAX_FILES_PER_UPLOAD,
  MAX_RATE_LIMIT_WAITS,
  RATE_LIMIT_THROTTLE_MS,
  moveItem,
  nextRunnable,
  PENDING_STATUSES,
  restoreBatch,
  runningCount,
  sanitizeBatchSettings,
  sortItems,
  type BatchItem,
  type BatchItemOptions,
  type BatchSettings,
  type BatchStatus,
  type PersistedBatch,
} from './queueModel';
import { classifyFailure, isTransientReason } from '../transcribeFailure';

export interface RunReport {
  status?: BatchStatus;
  progress?: number;
  stage?: string;
}

export interface RunContext {
  signal: AbortSignal;
  /** Progress of this try (only applied while the try is still the item's current one). */
  report: (r: RunReport) => void;
}

export interface RunOutput {
  projectId: string;
  title?: string;
  artist?: string;
  lineCount?: number;
  wordCount?: number;
  durationSec?: number;
  /** Done, with something to check (shown on the item). */
  warning?: string | null;
}

/** Does the work for one item: the file in, a saved project out. Throws on failure. */
export type BatchRunner = (item: BatchItem, file: File, ctx: RunContext) => Promise<RunOutput>;

export interface FileStore {
  put(id: string, file: File): Promise<boolean>;
  get(id: string): Promise<File | null>;
  delete(id: string): Promise<void>;
}

export interface BatchPersist {
  load(): unknown;
  save(state: PersistedBatch): void;
}

export interface BatchQueueOptions {
  runner?: BatchRunner;
  files: FileStore;
  persist?: BatchPersist;
  now?: () => number;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
  createId?: () => string;
  /** Called with the item when it finishes (done or failed for good). */
  onSettled?: (item: BatchItem) => void;
  /** The user pressed Retry (they may have fixed the cause: added credits, a key). */
  onManualRetry?: (item: BatchItem) => void;
}

export interface BatchState {
  items: BatchItem[];
  settings: BatchSettings;
  /** New items wait until then (a provider asked us to slow down). */
  cooldownUntil: number;
  /** False until a runner is attached (nothing starts before the app is ready). */
  ready: boolean;
}

interface Active {
  token: number;
  ctrl: AbortController;
  watch?: unknown;
}

/**
 * Watchdog (2026-12-23: songs sat for 10+ minutes and none came out). A try that reports nothing
 * for STALL_MS, or runs past its whole-try cap, is stopped and retried, so no song can hold a slot
 * (and the songs queued behind it) forever.
 */
export const STALL_MS = 6 * 60_000;
// 5x effort (2026-12-24): every mode does more work, so each try may run longer
export const MAX_TRY_MS: Record<'fastest' | 'powerful' | 'max', number> = { fastest: 35 * 60_000, powerful: 55 * 60_000, max: 100 * 60_000 };
const WATCH_EVERY_MS = 15_000;

let idSeq = 0;

export class BatchQueue {
  private items: BatchItem[] = [];
  private settings: BatchSettings;
  private runner: BatchRunner | null;
  private readonly files: FileStore;
  private readonly persist?: BatchPersist;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (h: unknown) => void;
  private readonly createId: () => string;
  private readonly onSettled?: (item: BatchItem) => void;
  private readonly onManualRetry?: (item: BatchItem) => void;
  /** After a rate limit only one song runs at a time until then. */
  private throttleUntil = 0;
  private readonly active = new Map<string, Active>();
  private readonly retryTimers = new Map<string, unknown>();
  private cooldownTimer: unknown = null;
  private cooldownUntil = 0;
  private tokenSeq = 0;
  private listeners = new Set<(s: BatchState) => void>();
  private snapshot: BatchState;

  constructor(opts: BatchQueueOptions) {
    this.runner = opts.runner ?? null;
    this.files = opts.files;
    this.persist = opts.persist;
    this.now = opts.now ?? (() => Date.now());
    this.random = opts.random ?? Math.random;
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.createId = opts.createId ?? (() => `batch_${Date.now().toString(36)}_${(idSeq++).toString(36)}_${Math.random().toString(36).slice(2, 7)}`);
    this.onSettled = opts.onSettled;
    this.onManualRetry = opts.onManualRetry;
    const restored = restoreBatch(this.persist?.load() ?? null);
    this.items = restored.items;
    this.settings = restored.settings;
    this.snapshot = this.makeSnapshot();
  }

  // ------------------------------------------------------------------ reading
  getState(): BatchState {
    return this.snapshot;
  }

  subscribe(fn: (s: BatchState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get(id: string): BatchItem | undefined {
    return this.items.find((i) => i.id === id);
  }

  // ------------------------------------------------------------------ wiring
  /** Starts the queue with the app's runner (items saved before a reload carry on now). */
  attach(runner: BatchRunner): void {
    this.runner = runner;
    this.commit();
    this.pump();
  }

  detach(): void {
    this.runner = null;
    this.commit();
  }

  // ------------------------------------------------------------------ adding
  /**
   * Adds files to the top of the queue, newest first (one item each). `options` applies to every file; the
   * user can change any item's options afterwards. Returns the new items.
   */
  async add(files: File[], options: Partial<BatchItemOptions> & Pick<BatchItemOptions, 'syncEffort'>, meta?: (file: File) => Partial<Pick<BatchItem, 'thumb' | 'kind'>>): Promise<BatchItem[]> {
    // Newest on top (the user, 2026-12-22: "place them on the top, most recent to oldest"): the new
    // files go to the front of the list, in the order they were picked, and everything already
    // there moves down below them.
    const base = 0;
    if (files.length) this.items = this.items.map((i) => ({ ...i, order: i.order + files.length }));
    const added: BatchItem[] = [];
    // one pick adds at most 50 (the UI says so); every item waits its turn for a free slot
    files = files.slice(0, MAX_FILES_PER_UPLOAD);
    files.forEach((file, k) => {
      const kind: BatchItem['kind'] = /^video\//.test(file.type) || /\.(mp4|mov|m4v|webm|mkv|avi|3gp)$/i.test(file.name) ? 'video' : 'audio';
      added.push({
        id: this.createId(),
        fileName: file.name || `File ${k + 1}`,
        fileSize: file.size,
        fileType: file.type,
        kind,
        addedAt: this.now(),
        order: base + k,
        status: 'queued',
        progress: 0,
        stage: '',
        attempts: 0,
        error: null,
        nextRetryAt: null,
        options: { ...defaultItemOptions(options.syncEffort), ...options },
        ...(meta?.(file) ?? {}),
      });
    });
    // Show them and start right away (50 videos copied to device storage first could take minutes
    // and made the app look stuck); the work runs from memory, and each file is kept on the device
    // one at a time in the background so a reload can still pick the queue up.
    this.memoryFiles = new Map([...this.memoryFiles, ...added.map((it, k) => [it.id, files[k]] as const)]);
    this.items = [...this.items, ...added];
    this.commit();
    this.pump();
    this.keepOnDevice(added.map((it, k) => [it.id, files[k]] as const));
    return added;
  }

  private keepChain: Promise<void> = Promise.resolve();
  /** Saves files to the device store one at a time (never 50 big writes at once). */
  private keepOnDevice(list: ReadonlyArray<readonly [string, File]>): void {
    for (const [id, file] of list) {
      this.keepChain = this.keepChain.then(async () => {
        if (!this.get(id)) return; // removed meanwhile
        const ok = await this.files.put(id, file).catch(() => false);
        if (!this.get(id)) {
          void this.files.delete(id).catch(() => undefined);
          return;
        }
        if (!ok) {
          const it = this.get(id);
          if (it && it.status === 'queued') this.update(id, { stage: 'Kept for this session only (device storage is full)' });
        }
      });
    }
  }

  /** Resolves once every file added so far has been offered to the device store (tests). */
  whenKept(): Promise<void> {
    return this.keepChain;
  }

  /** The files of this session (also used when device storage refused to keep one). */
  private memoryFiles = new Map<string, File>();

  /** Sets a thumbnail (or other display field) after the item was added. */
  patchDisplay(id: string, patch: Partial<Pick<BatchItem, 'thumb' | 'durationSec'>>): void {
    this.update(id, patch);
  }

  /** Changes what the user chose for an item (hints, lyrics, effort, style). */
  updateOptions(id: string, patch: Partial<BatchItemOptions>): void {
    const it = this.get(id);
    if (!it) return;
    this.update(id, { options: { ...it.options, ...patch } });
  }

  updateOptionsMany(ids: Iterable<string>, patch: Partial<BatchItemOptions>): void {
    const set = new Set(ids);
    this.items = this.items.map((i) => (set.has(i.id) ? { ...i, options: { ...i.options, ...patch } } : i));
    this.commit();
  }

  setSettings(patch: Partial<BatchSettings>): void {
    this.settings = sanitizeBatchSettings({ ...this.settings, ...patch });
    this.commit();
    this.pump();
  }

  // ------------------------------------------------------------------ control
  pause(id: string): void {
    const it = this.get(id);
    if (!it || !(PENDING_STATUSES.includes(it.status))) return;
    this.stop(id);
    this.update(id, { status: 'paused', stage: isRunning(it.status) ? 'Paused (starts again from the beginning)' : 'Paused', nextRetryAt: null });
    this.pump();
  }

  resume(id: string): void {
    const it = this.get(id);
    if (!it || it.status !== 'paused') return;
    this.update(id, { status: 'queued', stage: '', progress: 0 });
    this.pump();
  }

  cancel(id: string): void {
    const it = this.get(id);
    if (!it || it.status === 'done' || it.status === 'cancelled') return;
    this.stop(id);
    this.update(id, { status: 'cancelled', stage: 'Cancelled', nextRetryAt: null, progress: 0 });
    this.pump();
  }

  /** Takes the item out of the queue (its project, if it finished, stays in Projects). */
  remove(id: string): void {
    this.stop(id);
    this.items = this.items.filter((i) => i.id !== id);
    this.memoryFiles.delete(id);
    void this.files.delete(id).catch(() => undefined);
    this.commit();
    this.pump();
  }

  /** Starts a failed / cancelled item again with fresh tries, or skips a retry's wait. */
  retryNow(id: string): void {
    const it = this.get(id);
    if (!it) return;
    if (it.status === 'retrying') {
      this.clearRetry(id);
      this.update(id, { status: 'queued', nextRetryAt: null, stage: 'Retrying now' });
    } else if (it.status === 'failed' || it.status === 'cancelled') {
      this.clearRetry(id);
      this.update(id, { status: 'queued', attempts: 0, interruptions: 0, error: null, nextRetryAt: null, progress: 0, stage: '', failureReason: null, autoResumes: 0, rateLimitWaits: 0 });
      this.onManualRetry?.(this.get(id) ?? it);
    } else return;
    this.pump();
  }

  move(id: string, to: 'up' | 'down' | 'top' | 'bottom'): void {
    this.items = moveItem(this.items, id, to);
    this.commit();
    this.pump();
  }

  pauseAll(): void {
    for (const it of this.items) if (PENDING_STATUSES.includes(it.status)) this.pause(it.id);
  }

  resumeAll(): void {
    this.items = this.items.map((i) => (i.status === 'paused' ? { ...i, status: 'queued' as const, stage: '', progress: 0 } : i));
    this.commit();
    this.pump();
  }

  cancelAll(): void {
    for (const it of this.items) if (it.status !== 'done' && it.status !== 'cancelled') this.cancel(it.id);
  }

  retryAllFailed(): void {
    for (const it of this.items) if (it.status === 'failed') this.retryNow(it.id);
  }

  /** Removes finished items from the list (their projects stay). */
  clearFinished(): void {
    const gone = this.items.filter((i) => i.status === 'done');
    this.items = this.items.filter((i) => i.status !== 'done');
    for (const g of gone) void this.files.delete(g.id).catch(() => undefined);
    this.commit();
  }

  // ------------------------------------------------------------------ engine
  private pump(): void {
    if (!this.runner) return;
    const now = this.now();
    if (this.cooldownUntil > now) {
      this.armCooldown(this.cooldownUntil - now);
      return;
    }
    // a provider asked us to slow down: one song at a time for a while instead of failing songs
    const limit = this.throttleUntil > now ? 1 : this.settings.concurrency;
    if (this.throttleUntil > now && runningCount(this.items) >= limit) this.armCooldown(this.throttleUntil - now);
    while (runningCount(this.items) < limit) {
      const next = nextRunnable(this.items);
      if (!next) break;
      this.start(next);
    }
  }

  private start(item: BatchItem): void {
    const runner = this.runner;
    if (!runner) return;
    const token = ++this.tokenSeq;
    const ctrl = new AbortController();
    this.active.set(item.id, { token, ctrl });
    const attempt = item.attempts + 1;
    this.update(item.id, {
      status: 'extracting',
      progress: 0,
      stage: attempt > 1 ? `Try ${attempt} of ${this.settings.maxAttempts}` : 'Starting',
      attempts: attempt,
      nextRetryAt: null,
      startedAt: this.now(),
    });
    const current = () => this.active.get(item.id)?.token === token;
    const startedAt = this.now();
    let lastReport = startedAt;
    const cap = MAX_TRY_MS[item.options.syncEffort] ?? MAX_TRY_MS.fastest;
    const watch = () => {
      const a = this.active.get(item.id);
      if (!a || a.token !== token) return;
      const now = this.now();
      const stalled = now - lastReport >= STALL_MS;
      if (stalled || now - startedAt >= cap) {
        this.active.delete(item.id);
        ctrl.abort();
        this.fail(
          item.id,
          new Error(stalled ? `No progress for ${Math.round(STALL_MS / 60_000)} min, so this try was stopped` : `This try ran past ${Math.round(cap / 60_000)} min, so it was stopped`)
        );
        this.pump();
        return;
      }
      a.watch = this.setTimer(watch, WATCH_EVERY_MS);
    };
    this.active.get(item.id)!.watch = this.setTimer(watch, WATCH_EVERY_MS);
    const ctx: RunContext = {
      signal: ctrl.signal,
      report: (r) => {
        if (!current()) return;
        lastReport = this.now();
        const patch: Partial<BatchItem> = {};
        if (r.status && isRunning(r.status)) patch.status = r.status;
        if (typeof r.progress === 'number' && Number.isFinite(r.progress)) {
          const cur = this.get(item.id)?.progress ?? 0;
          patch.progress = Math.max(cur, Math.max(0, Math.min(99, Math.round(r.progress))));
        }
        if (typeof r.stage === 'string' && r.stage) patch.stage = r.stage;
        this.update(item.id, patch);
      },
    };
    void (async () => {
      try {
        const file = this.memoryFiles.get(item.id) ?? (await this.files.get(item.id));
        if (!current()) return;
        if (!file) throw Object.assign(new Error('The file was not kept on this device. Remove it and add it again.'), { permanent: true });
        const out = await runner(this.get(item.id) ?? item, file, ctx);
        if (!current()) return;
        this.endActive(item.id);
        this.update(item.id, {
          status: 'done',
          progress: 100,
          stage: 'Done',
          error: null,
          failureReason: null,
          warning: out.warning || null,
          projectId: out.projectId,
          title: out.title,
          artist: out.artist,
          lineCount: out.lineCount,
          wordCount: out.wordCount,
          durationSec: out.durationSec ?? this.get(item.id)?.durationSec,
          finishedAt: this.now(),
        });
        this.memoryFiles.delete(item.id);
        void this.files.delete(item.id).catch(() => undefined);
        const done = this.get(item.id);
        if (done) this.onSettled?.(done);
      } catch (err) {
        if (!current()) return; // paused / cancelled / removed / watchdog: that already set the status
        this.endActive(item.id);
        this.fail(item.id, err);
      } finally {
        this.pump();
      }
    })();
  }

  private endActive(id: string): void {
    const a = this.active.get(id);
    if (a?.watch != null) this.clearTimer(a.watch);
    this.active.delete(id);
  }

  private fail(id: string, err: unknown): void {
    const it = this.get(id);
    if (!it) return;
    const info = classifyFailure(err);
    // our own readable sentences pass through; a raw provider text becomes the classified message
    // a readable sentence (ours, or the server's plain words) is kept; raw provider text (JSON, a
    // stack, a bare status) becomes the classified reason
    const raw = errorMessage(err);
    const message = (err as { reason?: unknown })?.reason || info.reason === 'unknown' || (raw.length <= 220 && !/[{}[\]]/.test(raw) && /\s/.test(raw.trim())) ? raw : info.message;
    const permanent = isPermanentError(err);
    const rateLimited = info.reason === 'rate_limit' || isRateLimitError(err);
    const waitSec = Number((err as { retryAfterSec?: unknown })?.retryAfterSec) || info.retryAfterSec || 0;
    const now = this.now();
    const base = { error: message, failureReason: rateLimited ? ('rate_limit' as const) : info.reason };
    if (rateLimited && !permanent && (it.rateLimitWaits ?? 0) < MAX_RATE_LIMIT_WAITS) {
      // a rate limit is not the song's fault: wait what the provider asked (or a backoff), without
      // using up a try, and run one song at a time for a while
      const waits = (it.rateLimitWaits ?? 0) + 1;
      const delay = Math.max(waitSec * 1000, backoffDelayMs(waits, this.settings, { random: this.random(), rateLimited: true }));
      const at = now + delay;
      this.update(id, { ...base, status: 'retrying', attempts: Math.max(0, it.attempts - 1), rateLimitWaits: waits, nextRetryAt: at, stage: `The AI is at its rate limit. Waiting ${Math.ceil(delay / 1000)} s, then trying again` });
      this.cooldownUntil = Math.max(this.cooldownUntil, at);
      this.throttleUntil = Math.max(this.throttleUntil, at + RATE_LIMIT_THROTTLE_MS);
      this.scheduleRequeue(id, delay, 'retrying');
      return;
    }
    if (!permanent && it.attempts < this.settings.maxAttempts) {
      const delay = Math.max(waitSec * 1000, backoffDelayMs(it.attempts, this.settings, { random: this.random(), rateLimited }));
      const at = now + delay;
      this.update(id, { ...base, status: 'retrying', nextRetryAt: at, stage: `Try ${it.attempts} failed. Trying again in ${Math.ceil(delay / 1000)} s` });
      if (rateLimited) {
        // the provider is busy: hold back every new start for the same wait
        this.cooldownUntil = Math.max(this.cooldownUntil, at);
        this.throttleUntil = Math.max(this.throttleUntil, at + RATE_LIMIT_THROTTLE_MS);
      }
      this.scheduleRequeue(id, delay, 'retrying');
      return;
    }
    const resumes = it.autoResumes ?? 0;
    const transient = !permanent && (rateLimited || isTransientReason(info.reason));
    if (transient && resumes < MAX_AUTO_RESUMES) {
      // waiting fixes it (rate limit, connection, busy service): it starts again by itself later;
      // Retry still starts it at once
      const delay = Math.max(waitSec * 1000, AUTO_RESUME_MS * Math.pow(2, resumes));
      const at = now + delay;
      this.update(id, { ...base, status: 'failed', nextRetryAt: at, stage: `Failed after ${it.attempts} ${it.attempts === 1 ? 'try' : 'tries'} · trying again by itself in ${Math.ceil(delay / 60_000)} min` });
      this.scheduleRequeue(id, delay, 'failed', { attempts: 0, autoResumes: resumes + 1, rateLimitWaits: 0 });
      return;
    }
    this.update(id, {
      ...base,
      status: 'failed',
      nextRetryAt: null,
      stage: permanent ? 'Failed' : `Failed after ${it.attempts} ${it.attempts === 1 ? 'try' : 'tries'}`,
    });
    const failed = this.get(id);
    if (failed) this.onSettled?.(failed);
  }

  /** Puts the item back in line after `ms` (if it is still waiting as `from`). */
  private scheduleRequeue(id: string, ms: number, from: BatchStatus, patch: Partial<BatchItem> = {}): void {
    this.clearRetry(id);
    this.retryTimers.set(
      id,
      this.setTimer(() => {
        this.retryTimers.delete(id);
        const cur = this.get(id);
        if (cur?.status !== from || cur.nextRetryAt == null) return;
        this.update(id, { ...patch, status: 'queued', nextRetryAt: null, ...(from === 'failed' ? { stage: 'Trying again by itself', progress: 0 } : {}) });
        this.pump();
      }, ms)
    );
  }

  private armCooldown(ms: number): void {
    if (this.cooldownTimer !== null) return;
    this.cooldownTimer = this.setTimer(() => {
      this.cooldownTimer = null;
      this.pump();
    }, Math.max(0, ms));
  }

  private stop(id: string): void {
    const a = this.active.get(id);
    if (a) {
      if (a.watch != null) this.clearTimer(a.watch);
      this.active.delete(id);
      a.ctrl.abort();
    }
    this.clearRetry(id);
  }

  private clearRetry(id: string): void {
    const t = this.retryTimers.get(id);
    if (t !== undefined) {
      this.clearTimer(t);
      this.retryTimers.delete(id);
    }
  }

  private notifying = false;
  private pendingNotify = false;

  private update(id: string, patch: Partial<BatchItem>): void {
    const keys = Object.keys(patch) as Array<keyof BatchItem>;
    if (keys.length === 0) return;
    let changed = false;
    this.items = this.items.map((i) => {
      if (i.id !== id) return i;
      if (!keys.some((k) => !Object.is(i[k], patch[k]))) return i;
      changed = true;
      return { ...i, ...patch };
    });
    if (!changed) return;
    // progress / stage ticks (many per second with 3 songs running) are shown at once but saved
    // at most every 2 s: writing a 50-item queue to storage on every tick stalls phones
    const tickOnly = Object.keys(patch).every((k) => k === 'progress' || k === 'stage');
    this.commit(tickOnly);
  }

  private makeSnapshot(): BatchState {
    return { items: sortItems(this.items), settings: this.settings, cooldownUntil: this.cooldownUntil, ready: this.runner !== null };
  }

  private saveTimer: unknown = null;

  private saveNow(): void {
    if (this.saveTimer !== null) {
      this.clearTimer(this.saveTimer);
      this.saveTimer = null;
    }
    try {
      this.persist?.save({ v: 1, items: this.items, settings: this.settings });
    } catch {
      /* storage full: the queue still works for this session */
    }
  }

  /** Writes any save that is still waiting (the page is being hidden / closed). */
  flush(): void {
    if (this.saveTimer !== null) this.saveNow();
  }

  private commit(deferSave = false): void {
    this.snapshot = this.makeSnapshot();
    if (!deferSave) this.saveNow();
    else if (this.saveTimer === null) {
      this.saveTimer = this.setTimer(() => {
        this.saveTimer = null;
        this.saveNow();
      }, 2000);
    }
    if (this.notifying) {
      this.pendingNotify = true;
      return;
    }
    this.notifying = true;
    try {
      for (const fn of this.listeners) fn(this.snapshot);
    } finally {
      this.notifying = false;
      if (this.pendingNotify) {
        this.pendingNotify = false;
        queueMicrotask(() => {
          for (const fn of this.listeners) fn(this.snapshot);
        });
      }
    }
  }
}

/** A file store that only keeps files in memory (tests, or no IndexedDB). */
export function memoryFileStore(): FileStore & { files: Map<string, File> } {
  const files = new Map<string, File>();
  return {
    files,
    async put(id, f) {
      files.set(id, f);
      return true;
    },
    async get(id) {
      return files.get(id) ?? null;
    },
    async delete(id) {
      files.delete(id);
    },
  };
}
