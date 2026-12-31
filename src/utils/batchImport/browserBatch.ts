/**
 * The app-wide batch upload queue (browser wiring, Dec 2026): the queue is saved in localStorage,
 * the picked files in IndexedDB (`starplaylist_batch_v1`), and each item runs the same import
 * pipeline as the Import window (importPipeline.ts). The App attaches the handlers that know the
 * signed-in account and save a finished project (attachBatchApp); until then nothing starts, so a
 * queue restored after a reload waits for the app to be ready.
 *
 * Decoding a song (or a video's audio) is the memory-heavy step, so only one (phones) or two
 * (computers) decode at a time even when 3 songs are being worked on; the rest of each song's work
 * (song search, transcription, sync, all network) runs fully side by side.
 */
import { applyTranslation, loadTranslateDefault } from '../lyricTranslate';
import { rateGuard } from '../rateGuard';
import type { LyricProject, LyricStyleConfig } from '../../types/studio';
import type { ApiKeyProvider, SongProviderPrefs } from '../songProviders';
import { runImportPipeline } from '../importPipeline';
import { isNetworkFetchError } from '../transcriptionPlan';
import { classifyMediaFile } from '../uploadMedia';
import { applyStyle, copySettings } from '../settingsCopy';
import { ByteBudget } from './byteBudget';
import { BatchQueue, type BatchPersist, type BatchRunner, type FileStore } from './batchQueue';
import { withTimeout } from '../stepTimeout';
import { MAX_FILES_PER_UPLOAD, PermanentBatchError, statusForStep, type BatchItem, type PersistedBatch } from './queueModel';
import { isPermanentAiError } from '../aiErrors';
import { describeDuplicateAudio, screenAudioUpload, type AudioDuplicate } from '../audioHistory';

export interface BatchAppHandlers {
  ownerId: string;
  defaults: () => { style: LyricStyleConfig; aspectRatio: LyricProject['aspectRatio']; timingOffsetMs: number };
  providerPrefs: () => SongProviderPrefs;
  apiKeyStatus: () => Partial<Record<ApiKeyProvider, boolean>> | null;
  /** A project to copy settings from (an item's "Apply these settings"). */
  findProject: (id: string) => LyricProject | undefined;
  /** Saves a finished song as a project (does not open it). */
  saveProject: (project: LyricProject, mediaBlob: Blob) => Promise<void>;
}

const LS_KEY = 'starplaylist.batchQueue.v1';
const DB_NAME = 'starplaylist_batch_v1';
const STORE = 'files';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no IndexedDB'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let dbPromise: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  if (!dbPromise) dbPromise = openDb().catch((e) => {
    dbPromise = null;
    throw e;
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const t = d.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

export const idbFileStore: FileStore = {
  async put(id, file) {
    try {
      // stored as a Blob with its name / type next to it (File survives structured clone in most
      // browsers, but not all older WebViews)
      await tx('readwrite', (s) => s.put({ blob: file, name: file.name, type: file.type, lastModified: file.lastModified }, id));
      return true;
    } catch {
      return false;
    }
  },
  async get(id) {
    try {
      const v = (await tx('readonly', (s) => s.get(id))) as { blob: Blob; name: string; type: string; lastModified?: number } | undefined;
      if (!v?.blob) return null;
      return v.blob instanceof File ? v.blob : new File([v.blob], v.name, { type: v.type, lastModified: v.lastModified });
    } catch {
      return null;
    }
  },
  async delete(id) {
    try {
      await tx('readwrite', (s) => s.delete(id));
    } catch {
      /* nothing to delete */
    }
  },
};

const lsPersist: BatchPersist = {
  load() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },
  save(state: PersistedBatch) {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
    } catch {
      // thumbnails make the saved queue too big for a full localStorage: save without them
      try {
        localStorage.setItem(LS_KEY, JSON.stringify({ ...state, items: state.items.map(({ thumb: _t, ...i }) => i) }));
      } catch {
        /* storage full: the queue still runs, it just won't survive a reload */
      }
    }
  },
};

/** A tiny counting lock (decode slots). */
export class Slots {
  private used = 0;
  private waiters: Array<() => void> = [];
  constructor(public size: number) {}
  async acquire(signal?: AbortSignal): Promise<() => void> {
    if (this.used >= this.size) {
      await new Promise<void>((resolve, reject) => {
        const go = () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        };
        const onAbort = () => {
          this.waiters = this.waiters.filter((w) => w !== go);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        this.waiters.push(go);
      });
    }
    this.used++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.used--;
      const next = this.waiters.shift();
      if (next) next();
    };
  }
}

function isPhone(): boolean {
  if (typeof navigator === 'undefined') return false;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (typeof mem === 'number' && mem <= 4);
}

// up to 5 songs at once (MAX_CONCURRENCY): a phone still decodes only what fits its memory budget
const decodeSlots = new ByteBudget(isPhone() ? 160 * 1024 * 1024 : 600 * 1024 * 1024, 5);

let handlers: BatchAppHandlers | null = null;

/** The pipeline, with a dropped connection reported in plain words (the queue retries it by itself). */
async function runImportPipelineFriendly(...args: Parameters<typeof runImportPipeline>): ReturnType<typeof runImportPipeline> {
  try {
    return await runImportPipeline(...args);
  } catch (err) {
    if (isNetworkFetchError(err)) throw new Error('The connection to the AI dropped. Retrying by itself.');
    throw err;
  }
}

/** The pipeline for one queue item: the file in, a saved project out. */
export const pipelineRunner: BatchRunner = async (item: BatchItem, file: File, ctx) => {
  const h = handlers;
  if (!h) throw new Error('The app is not ready yet.');
  const check = classifyMediaFile(file);
  if (!check.ok) throw new PermanentBatchError(check.error || 'Unsupported file. Use MP3, WAV, M4A, OGG, FLAC, MP4, MOV or WEBM.');
  ctx.report({ status: 'extracting', stage: 'Waiting for a free slot to read the audio', progress: 1 });
  const release = await decodeSlots.acquire(file.size, ctx.signal);
  try {
    const d = h.defaults();
    const res = await runImportPipelineFriendly(
      {
        file,
        ownerId: h.ownerId,
        titleHint: item.options.titleHint,
        artistHint: item.options.artistHint,
        languageHint: item.options.languageHint,
        existingLyrics: item.options.existingLyrics,
        syncEffort: item.options.syncEffort,
        providerPrefs: h.providerPrefs(),
        apiKeyStatus: h.apiKeyStatus(),
        defaultStyle: d.style,
        defaultAspectRatio: d.aspectRatio,
        defaultTimingOffsetMs: d.timingOffsetMs,
        signal: ctx.signal,
        // The same queue item always makes the same project (Dec 2026): a retry, or a run that
        // starts again after a reload, replaces its project instead of adding a duplicate.
        projectId: batchProjectId(item.id),
        // tries left: a rate limit / busy AI is retried by the queue before lower-quality fallbacks
        deferRescueForRetry: item.attempts < (instance?.getState().settings.maxAttempts ?? 3),
      },
      {
        onProgress: (p) => ctx.report({ progress: p }),
        onStage: (s) => ctx.report({ stage: s }),
        onAlive: () => ctx.report({}),
        onStep: (id, status) => {
          if (status === 'active') ctx.report({ status: statusForStep(id) });
          // the heavy decode is over: let the next song read its audio
          if (id === 'extract' && status === 'done') release();
        },
      }
    );
    release();
    if (!res || ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    ctx.report({ status: 'saving', stage: 'Saving the project', progress: 99 });
    // the item's latest choices (the user may have changed them while it ran)
    let project = res.project;
    const live = batchQueue().get(item.id)?.options ?? item.options;
    if (live.settingsCopy) {
      const from = h.findProject(live.settingsCopy.fromProjectId);
      if (from) project = copySettings(from, project, live.settingsCopy.groups);
    }
    if (live.styleId) project = applyStyle(project, live.styleId);
    // "Translate new songs to …" (batch-wide default, off unless turned on): never blocks the save
    const tr = loadTranslateDefault();
    if (tr.on && project.lyrics.length) {
      ctx.report({ stage: 'Translating the lyrics…' });
      try {
        project = (await withTimeout(applyTranslation(project, tr), 25_000, 'Translating')).project;
      } catch (err) {
        project = { ...project, style: { ...project.style, lyricsTranslate: tr } };
        console.warn('Batch translate skipped:', err instanceof Error ? err.message : String(err));
      }
    }
    // the project is in the list at once; a device store that never answers can't hold the slot
    await withTimeout(h.saveProject(project, res.mediaBlob), 90_000, 'Saving the project');
    return {
      projectId: project.id,
      title: project.title,
      artist: project.artist,
      lineCount: res.lineCount,
      wordCount: res.wordCount,
      durationSec: project.durationSec,
      ...(res.quality ? { quality: { level: res.quality.level, note: res.quality.note, ...(res.quality.tried?.length ? { tried: res.quality.tried } : {}) } } : {}),
      ...(project.transcribedBy ? { provider: project.transcribedBy } : {}),
      ...(res.song ? { song: { title: res.song.title, artist: res.song.artist, confidence: res.song.confidence, signals: res.song.signals, ...(res.song.lyricsSource ? { lyricsSource: res.song.lyricsSource } : {}), ...(res.song.pinned ? { pinned: res.song.pinned } : {}), ...(res.song.lyricsSynced ? { lyricsSynced: true } : {}), ...(res.song.note ? { note: res.song.note } : {}), ...(res.song.alternatives?.length ? { alternatives: res.song.alternatives } : {}), ...(res.song.section ? { section: res.song.section } : {}), ...(res.song.sectionChoices?.length ? { sectionChoices: res.song.sectionChoices } : {}) } } : {}),
      ...(res.review ? { review: { count: res.review.count, note: res.review.note } } : {}),
    };
  } catch (err) {
    // a missing / refused AI key or a content refusal: retrying the item can't help
    if (!(err instanceof PermanentBatchError) && isPermanentAiError(err)) {
      throw new PermanentBatchError(err instanceof Error ? err.message : String(err));
    }
    throw err;
  } finally {
    release();
  }
};

/** The project id a queue item saves to (stable across retries and reloads). */
export function batchProjectId(itemId: string): string {
  const clean = itemId.replace(/[^a-zA-Z0-9_-]/g, '').replace(/^batch_/, '').slice(0, 100);
  return `proj_b_${clean || 'item'}`;
}

let instance: BatchQueue | null = null;

export function batchQueue(): BatchQueue {
  if (!instance) {
    instance = new BatchQueue({
      files: idbFileStore,
      persist: lsPersist,
      pausedUntil: () => rateGuard.pausedUntil(),
      // the pause lives in memory only (never saved), ends on its own timer, and "Start now" ends it
      pauseControl: { subscribe: (fn) => rateGuard.subscribe(fn), clear: () => rateGuard.clear() },
    });
  }
  return instance;
}

/** The App: start the queue with this account's handlers (call again when they change). */
export function attachBatchApp(next: BatchAppHandlers | null): void {
  handlers = next;
  if (next) batchQueue().attach(pipelineRunner);
  else batchQueue().detach();
  if (!flushHooked && typeof window !== 'undefined') {
    flushHooked = true;
    // progress is saved every 2 s; write the latest before the page goes away
    window.addEventListener('pagehide', () => batchQueue().flush());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') batchQueue().flush();
      // back in view: phones throttle timers in hidden tabs, so look at the queue again now
      else batchQueue().retick();
    });
    window.addEventListener('online', () => batchQueue().retick());
  }
}
let flushHooked = false;

/** A small first-frame picture of a video (best effort, ~120 px wide JPEG data URL). */
export function videoThumbnail(file: File, widthPx = 120): Promise<string | null> {
  if (typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(file);
    let done = false;
    const finish = (val: string | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), 6000);
    v.muted = true;
    v.preload = 'metadata';
    v.playsInline = true;
    v.onloadedmetadata = () => {
      try {
        v.currentTime = Math.min(1.5, (v.duration || 3) / 3);
      } catch {
        finish(null);
      }
    };
    v.onseeked = () => {
      try {
        const w = widthPx;
        const h = Math.max(1, Math.round((w * (v.videoHeight || 9)) / (v.videoWidth || 16)));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        c.getContext('2d')?.drawImage(v, 0, 0, w, h);
        finish(c.toDataURL('image/jpeg', 0.6));
      } catch {
        finish(null);
      }
    };
    v.onerror = () => finish(null);
    v.src = url;
  });
}

export interface AddFilesResult {
  added: BatchItem[];
  /** Files past the 50 a single pick can add. */
  overLimit: number;
  /** Files that are not audio or video (left out). */
  unsupported: string[];
  /** Files skipped because their audio is already in the audio history or earlier in this pick. */
  duplicates: AudioDuplicate[];
}

/** What a pick of `files` will add: supported files first-come, at most 50. Pure. */
export function planBatchAdd<F extends { name: string; type: string; size: number }>(files: F[], limit = MAX_FILES_PER_UPLOAD): { take: F[]; overLimit: number; unsupported: string[] } {
  const unsupported: string[] = [];
  const ok: F[] = [];
  for (const f of files) {
    if (classifyMediaFile(f).ok) ok.push(f);
    else unsupported.push(f.name);
  }
  return { take: ok.slice(0, limit), overLimit: Math.max(0, ok.length - limit), unsupported };
}

/** One short note about files a pick left out (or null when it took them all). */
export function describeSkippedFiles(r: Pick<AddFilesResult, 'overLimit' | 'unsupported'> & { duplicates?: readonly AudioDuplicate[] }): string | null {
  const parts: string[] = [];
  if (r.overLimit) parts.push(`Up to ${MAX_FILES_PER_UPLOAD} files can be added at once, so the first ${MAX_FILES_PER_UPLOAD} were added. Add the other ${r.overLimit} next.`);
  if (r.unsupported.length) parts.push(`${r.unsupported.length === 1 ? `"${r.unsupported[0]}" is` : `${r.unsupported.length} files are`} not audio or video and ${r.unsupported.length === 1 ? 'was' : 'were'} left out.`);
  const duplicateNote = describeDuplicateAudio(r.duplicates || []);
  if (duplicateNote) parts.push(duplicateNote);
  return parts.length ? parts.join(' ') : null;
}

// Video thumbnails are made one at a time, after the files are queued: 50 videos opened at once
// would load 50 video decoders on a phone.
const thumbJobs: Array<() => Promise<void>> = [];
let thumbBusy = false;
function pumpThumbs(): void {
  if (thumbBusy) return;
  const job = thumbJobs.shift();
  if (!job) return;
  thumbBusy = true;
  void job().finally(() => {
    thumbBusy = false;
    pumpThumbs();
  });
}

/**
 * Adds files to the queue (at most 50 per pick), skipping audio that is already in the account's
 * audio history or repeated in the same pick. Video thumbnails are filled in one by one.
 */
export async function addFilesToBatch(
  files: File[],
  options: Parameters<BatchQueue['add']>[1],
  ownerId: string = handlers?.ownerId || 'local'
): Promise<AddFilesResult> {
  const q = batchQueue();
  const plan = planBatchAdd(files);
  const screened = plan.take.length
    ? await screenAudioUpload(ownerId, plan.take)
    : { accepted: [] as Array<{ file: File; key: string }>, duplicates: [] as AudioDuplicate[] };
  const toAdd = screened.accepted.map((a) => a.file);
  const added = toAdd.length ? await q.add(toAdd, options) : [];
  added.forEach((it, k) => {
    if (it.kind !== 'video') return;
    const f = toAdd[k];
    thumbJobs.push(async () => {
      if (!q.get(it.id)) return; // removed meanwhile
      const thumb = await videoThumbnail(f, 96);
      if (thumb) q.patchDisplay(it.id, { thumb });
    });
  });
  pumpThumbs();
  return { added, overLimit: plan.overLimit, unsupported: plan.unsupported, duplicates: screened.duplicates };
}
