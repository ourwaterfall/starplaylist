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
import type { LyricProject, LyricStyleConfig } from '../../types/studio';
import type { ApiKeyProvider, SongProviderPrefs } from '../songProviders';
import { runImportPipeline } from '../importPipeline';
import { isNetworkFetchError } from '../transcriptionPlan';
import { classifyMediaFile } from '../uploadMedia';
import { applyStyle, copySettings } from '../settingsCopy';
import { ByteBudget } from './byteBudget';
import { BatchQueue, type BatchPersist, type BatchRunner, type FileStore } from './batchQueue';
import { withTimeout } from '../stepTimeout';
import { PermanentBatchError, statusForStep, type BatchItem, type PersistedBatch } from './queueModel';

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

const decodeSlots = new ByteBudget(isPhone() ? 160 * 1024 * 1024 : 600 * 1024 * 1024, 4);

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
    // the project is in the list at once; a device store that never answers can't hold the slot
    await withTimeout(h.saveProject(project, res.mediaBlob), 90_000, 'Saving the project');
    return {
      projectId: project.id,
      title: project.title,
      artist: project.artist,
      lineCount: res.lineCount,
      wordCount: res.wordCount,
      durationSec: project.durationSec,
    };
  } finally {
    release();
  }
};

let instance: BatchQueue | null = null;

export function batchQueue(): BatchQueue {
  if (!instance) {
    instance = new BatchQueue({ files: idbFileStore, persist: lsPersist });
  }
  return instance;
}

/** The App: start the queue with this account's handlers (call again when they change). */
export function attachBatchApp(next: BatchAppHandlers | null): void {
  handlers = next;
  if (next) batchQueue().attach(pipelineRunner);
  else batchQueue().detach();
}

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

// Phones only have a handful of video decoders: making 50 thumbnails at once starved the songs
// being worked on. Thumbnails are made one at a time, after the work has started.
let thumbChain: Promise<void> = Promise.resolve();

/** Adds files to the queue, with a video's thumbnail filled in shortly after. */
export async function addFilesToBatch(files: File[], options: Parameters<BatchQueue['add']>[1]): Promise<BatchItem[]> {
  const q = batchQueue();
  const added = await q.add(files, options);
  added.forEach((it, k) => {
    if (it.kind !== 'video') return;
    thumbChain = thumbChain.then(async () => {
      if (!q.get(it.id)) return;
      const thumb = await videoThumbnail(files[k]);
      if (thumb && q.get(it.id)) q.patchDisplay(it.id, { thumb });
    });
  });
  return added;
}
