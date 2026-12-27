/**
 * Where the export queue lives between app opens: IndexedDB database `cadence_export_queue_v1`
 *  - `jobs`:  one record per job (the frozen project snapshot + settings + status),
 *  - `blobs`: input files copied at queue time (song, background video, photos) and finished videos.
 * Blobs stored in IndexedDB are kept on disk by the browser, so finished videos do not sit in the
 * page's memory while they wait to be downloaded.
 *
 * Inputs are de-duplicated by a content fingerprint, so ten variants of one song store the song once.
 */
import type { ExportJob } from './queueModel';
import { serializeJob } from './queueModel';

export interface QueueStorage {
  loadJobs(): Promise<unknown[]>;
  putJob(job: ExportJob): Promise<void>;
  putJobs(jobs: ExportJob[]): Promise<void>;
  deleteJob(id: string): Promise<void>;
  putBlob(key: string, blob: Blob): Promise<void>;
  getBlob(key: string): Promise<Blob | null>;
  hasBlob(key: string): Promise<boolean>;
  deleteBlob(key: string): Promise<void>;
  listBlobKeys(): Promise<string[]>;
}

// ---------------------------------------------------------------------------------------------
// Fingerprints
// ---------------------------------------------------------------------------------------------

const EDGE_BYTES = 256 * 1024;

function hex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Content key for an input file: size + type + SHA-256 of its first and last 256 KB (fast even for
 * a 200 MB video). Falls back to a random key where WebCrypto is missing (then no de-duplication).
 */
export async function blobFingerprint(blob: Blob, prefix = 'in'): Promise<string> {
  const subtle = (globalThis as { crypto?: Crypto }).crypto?.subtle;
  if (!subtle) return `${prefix}:${blob.size}:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const head = blob.slice(0, EDGE_BYTES);
  const tail = blob.size > EDGE_BYTES ? blob.slice(Math.max(EDGE_BYTES, blob.size - EDGE_BYTES)) : new Blob([]);
  const bytes = new Uint8Array(await new Blob([head, tail]).arrayBuffer());
  const digest = await subtle.digest('SHA-256', bytes);
  return `${prefix}:${blob.size}:${hex(digest).slice(0, 32)}`;
}

export function outputKeyFor(jobId: string): string {
  return `out:${jobId}`;
}

// ---------------------------------------------------------------------------------------------
// In-memory storage (tests, and the fallback when IndexedDB is unavailable, e.g. private mode)
// ---------------------------------------------------------------------------------------------

export function memoryQueueStorage(): QueueStorage & { jobs: Map<string, ExportJob>; blobs: Map<string, Blob> } {
  const jobs = new Map<string, ExportJob>();
  const blobs = new Map<string, Blob>();
  return {
    jobs,
    blobs,
    async loadJobs() {
      return Array.from(jobs.values()).map((j) => serializeJob(j));
    },
    async putJob(job) {
      jobs.set(job.id, serializeJob(job));
    },
    async putJobs(list) {
      for (const j of list) jobs.set(j.id, serializeJob(j));
    },
    async deleteJob(id) {
      jobs.delete(id);
    },
    async putBlob(key, blob) {
      blobs.set(key, blob);
    },
    async getBlob(key) {
      return blobs.get(key) ?? null;
    },
    async hasBlob(key) {
      return blobs.has(key);
    },
    async deleteBlob(key) {
      blobs.delete(key);
    },
    async listBlobKeys() {
      return Array.from(blobs.keys());
    },
  };
}

/** A store that refuses everything (IndexedDB not available in this frame): lets the resilient store
 *  treat "no IndexedDB at all" like any other refusal, server backup included. */
export function refusingQueueStorage(why = 'Storage is not available in this browser frame.'): QueueStorage {
  const no = async (): Promise<never> => {
    throw new DOMException(why, 'SecurityError');
  };
  return { loadJobs: no, putJob: no, putJobs: no, deleteJob: no, putBlob: no, getBlob: no, hasBlob: no, deleteBlob: no, listBlobKeys: no };
}

// ---------------------------------------------------------------------------------------------
// IndexedDB storage
// ---------------------------------------------------------------------------------------------

const DB_NAME = 'cadence_export_queue_v1';
const JOBS = 'jobs';
const BLOBS = 'blobs';

function reqP<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new DOMException('Transaction aborted', 'AbortError'));
  });
}

export function indexedDbQueueStorage(): QueueStorage | null {
  try {
    if (typeof indexedDB === 'undefined' || !indexedDB) return null;
  } catch {
    // opaque-origin frames throw SecurityError on merely reading window.indexedDB
    return null;
  }
  let dbP: Promise<IDBDatabase> | null = null;
  const db = () => {
    if (!dbP) {
      dbP = new Promise<IDBDatabase>((resolve, reject) => {
        let req: IDBOpenDBRequest;
        try {
          req = indexedDB.open(DB_NAME, 1);
        } catch (err) {
          dbP = null;
          reject(err);
          return;
        }
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains(JOBS)) d.createObjectStore(JOBS, { keyPath: 'id' });
          if (!d.objectStoreNames.contains(BLOBS)) d.createObjectStore(BLOBS);
        };
        req.onsuccess = () => {
          const d = req.result;
          d.onversionchange = () => {
            d.close();
            dbP = null;
          };
          resolve(d);
        };
        req.onerror = () => {
          dbP = null;
          reject(req.error);
        };
        // another tab holds an older version open: fail fast instead of waiting (memory fallback)
        req.onblocked = () => {
          dbP = null;
          reject(new DOMException('Export storage is blocked by another tab.', 'InvalidStateError'));
        };
      });
    }
    return dbP;
  };
  return {
    async loadJobs() {
      const d = await db();
      return reqP(d.transaction(JOBS, 'readonly').objectStore(JOBS).getAll());
    },
    async putJob(job) {
      const d = await db();
      const tx = d.transaction(JOBS, 'readwrite');
      tx.objectStore(JOBS).put(serializeJob(job));
      await txDone(tx);
    },
    async putJobs(list) {
      if (!list.length) return;
      const d = await db();
      const tx = d.transaction(JOBS, 'readwrite');
      for (const j of list) tx.objectStore(JOBS).put(serializeJob(j));
      await txDone(tx);
    },
    async deleteJob(id) {
      const d = await db();
      const tx = d.transaction(JOBS, 'readwrite');
      tx.objectStore(JOBS).delete(id);
      await txDone(tx);
    },
    async putBlob(key, blob) {
      const d = await db();
      const tx = d.transaction(BLOBS, 'readwrite');
      tx.objectStore(BLOBS).put(blob, key);
      await txDone(tx);
    },
    async getBlob(key) {
      const d = await db();
      const v = await reqP(d.transaction(BLOBS, 'readonly').objectStore(BLOBS).get(key));
      return v instanceof Blob ? v : null;
    },
    async hasBlob(key) {
      const d = await db();
      const n = await reqP(d.transaction(BLOBS, 'readonly').objectStore(BLOBS).count(key));
      return n > 0;
    },
    async deleteBlob(key) {
      const d = await db();
      const tx = d.transaction(BLOBS, 'readwrite');
      tx.objectStore(BLOBS).delete(key);
      await txDone(tx);
    },
    async listBlobKeys() {
      const d = await db();
      const keys = await reqP(d.transaction(BLOBS, 'readonly').objectStore(BLOBS).getAllKeys());
      return keys.map((k) => String(k));
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Resilient storage: IndexedDB with timeouts, falling back to memory
// ---------------------------------------------------------------------------------------------

class StorageTimeout extends Error {
  constructor(op: string) {
    super(`Export storage did not answer (${op}).`);
    this.name = 'StorageTimeout';
  }
}

function bounded<T>(p: Promise<T>, ms: number, op: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new StorageTimeout(op)), ms);
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/** Why the store fell back to memory (drives the queue's note). */
export type StorageTrouble = 'refused' | 'full' | 'slow';

export function classifyStorageError(err: unknown): StorageTrouble {
  if (err instanceof StorageTimeout) return 'slow';
  const name = (err as { name?: string } | null)?.name ?? '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (name === 'QuotaExceededError' || /quota|disk.?full|no space/i.test(msg)) return 'full';
  return 'refused';
}

export interface ResilientOptions {
  /**
   * A last-resort copy of input files somewhere else (the app server), used only when the primary
   * store refused a file, and read back when neither memory nor the primary store has it.
   */
  backup?: { put(key: string, blob: Blob): Promise<boolean>; get(key: string): Promise<Blob | null> };
  /** How long the primary store is skipped after it hung (then it is tried again). */
  coolOffMs?: number;
  now?: () => number;
  /** Waits for a small step / a big file (tests shorten them). */
  timeouts?: { small: number; big: number; readWhileCooling?: number };
}

const isInputKey = (key: string) => key.startsWith('in:');

/**
 * IndexedDB as the main store, memory as the safety net. On some phones / embedded previews
 * IndexedDB refuses (SecurityError, quota) or never answers (a blocked open, a stuck transaction):
 * every queue step used to wait on it, so "Export now" spun forever and nothing rendered. Each call
 * is bounded; a refusal keeps that item in memory (this session only), and a store that hangs is
 * skipped for a short cool-off, then tried again.
 *
 * Input files (songs, videos, photos) are also always kept in memory for the session, whatever the
 * primary store answered: until 2026-12-27 a single slow save marked the store dead for the rest of
 * the session, and every later read of a song already saved in IndexedDB returned nothing, so those
 * exports failed with "The song file for this export is missing" and Retry failed the same way.
 * Reads of files still go to the primary store after a hang (a stuck write does not mean reads
 * fail), and when nothing has the file the optional backup copy is fetched.
 *
 * `onDegraded` tells the UI why files are being kept in memory (once per kind of trouble).
 */
export function resilientQueueStorage(primary: QueueStorage, onDegraded?: (reason: string, kind: StorageTrouble) => void, opts: ResilientOptions = {}): QueueStorage {
  const mem = memoryQueueStorage();
  const SMALL = opts.timeouts?.small ?? 8_000;
  const BIG = opts.timeouts?.big ?? 90_000;
  /** Reading a file while the store is cooling off after a hang: try, but do not wait as long. */
  const READ_WHILE_COOLING = opts.timeouts?.readWhileCooling ?? 15_000;
  const coolOffMs = opts.coolOffMs ?? 60_000;
  const now = opts.now ?? (() => Date.now());
  let coolUntil = 0;
  const warned = new Set<StorageTrouble>();
  const cooling = () => now() < coolUntil;
  const degrade = (err: unknown, ms: number) => {
    // a small step that hangs means the store is stuck; a big file that is slow to write does not
    if (err instanceof StorageTimeout && ms <= SMALL) coolUntil = now() + coolOffMs;
    const kind = classifyStorageError(err);
    if (!warned.has(kind)) {
      warned.add(kind);
      onDegraded?.(err instanceof Error ? err.message : String(err), kind);
    }
  };
  const tryPrimary = async <T>(op: string, ms: number, fn: () => Promise<T>, opt: { evenIfCooling?: boolean } = {}): Promise<{ ok: true; v: T } | { ok: false }> => {
    if (cooling() && !opt.evenIfCooling) return { ok: false };
    try {
      return { ok: true, v: await bounded(fn(), ms, op) };
    } catch (err) {
      degrade(err, ms);
      return { ok: false };
    }
  };
  const fromBackup = async (key: string): Promise<Blob | null> => {
    if (!opts.backup || !isInputKey(key)) return null;
    const b = await opts.backup.get(key).catch(() => null);
    if (b) await mem.putBlob(key, b);
    return b;
  };
  return {
    async loadJobs() {
      const r = await tryPrimary('read jobs', SMALL, () => primary.loadJobs());
      const fromMem = await mem.loadJobs();
      if (!r.ok) return fromMem;
      const ids = new Set(fromMem.map((j) => (j as { id?: string }).id));
      return [...r.v.filter((j) => !ids.has((j as { id?: string }).id)), ...fromMem];
    },
    async putJob(job) {
      const r = await tryPrimary('save job', SMALL, () => primary.putJob(job));
      if (!r.ok) await mem.putJob(job);
      else mem.jobs.delete(job.id);
    },
    async putJobs(list) {
      if (!list.length) return;
      const r = await tryPrimary('save jobs', SMALL, () => primary.putJobs(list));
      if (!r.ok) await mem.putJobs(list);
      else for (const j of list) mem.jobs.delete(j.id);
    },
    async deleteJob(id) {
      await mem.deleteJob(id);
      await tryPrimary('delete job', SMALL, () => primary.deleteJob(id));
    },
    async putBlob(key, blob) {
      // inputs stay reachable for this session no matter what the primary store does with them
      if (isInputKey(key)) await mem.putBlob(key, blob);
      const r = await tryPrimary('save file', BIG, () => primary.putBlob(key, blob));
      if (!r.ok) {
        if (!isInputKey(key)) await mem.putBlob(key, blob);
        // the page's copy is all there is: keep one on the server too (survives a reload)
        else if (opts.backup) void opts.backup.put(key, blob).catch(() => false);
      }
    },
    async getBlob(key) {
      const m = await mem.getBlob(key);
      if (m) return m;
      const r = await tryPrimary('read file', cooling() ? READ_WHILE_COOLING : BIG, () => primary.getBlob(key), { evenIfCooling: true });
      if (r.ok && r.v) {
        if (isInputKey(key)) await mem.putBlob(key, r.v);
        return r.v;
      }
      return fromBackup(key);
    },
    async hasBlob(key) {
      if (await mem.hasBlob(key)) return true;
      const r = await tryPrimary('check file', SMALL, () => primary.hasBlob(key));
      return r.ok ? r.v : false;
    },
    async deleteBlob(key) {
      await mem.deleteBlob(key);
      await tryPrimary('delete file', SMALL, () => primary.deleteBlob(key));
    },
    async listBlobKeys() {
      const r = await tryPrimary('list files', SMALL, () => primary.listBlobKeys());
      const m = await mem.listBlobKeys();
      return Array.from(new Set([...(r.ok ? r.v : []), ...m]));
    },
  };
}
