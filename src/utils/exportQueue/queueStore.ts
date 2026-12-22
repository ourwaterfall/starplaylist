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

/**
 * IndexedDB as the main store, memory as the safety net. On some phones / embedded previews
 * IndexedDB refuses (SecurityError, quota) or never answers (a blocked open, a stuck transaction):
 * every queue step used to wait on it, so "Export now" spun forever and nothing rendered. Now each
 * call is bounded; a refusal keeps that item in memory (this session only), and a store that hangs
 * is dropped for the rest of the session. `onDegraded` tells the UI the queue is session-only.
 */
export function resilientQueueStorage(primary: QueueStorage, onDegraded?: (reason: string) => void): QueueStorage {
  const mem = memoryQueueStorage();
  const SMALL = 8_000;
  const BIG = 90_000;
  let dead = false;
  let warned = false;
  const degrade = (err: unknown, ms: number) => {
    // a small step that hangs means the store is stuck; a big file that is slow to write does not
    if (err instanceof StorageTimeout && ms <= SMALL) dead = true;
    if (!warned) {
      warned = true;
      onDegraded?.(err instanceof Error ? err.message : String(err));
    }
  };
  const tryPrimary = async <T>(op: string, ms: number, fn: () => Promise<T>): Promise<{ ok: true; v: T } | { ok: false }> => {
    if (dead) return { ok: false };
    try {
      return { ok: true, v: await bounded(fn(), ms, op) };
    } catch (err) {
      degrade(err, ms);
      return { ok: false };
    }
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
      const r = await tryPrimary('save file', BIG, () => primary.putBlob(key, blob));
      if (!r.ok) await mem.putBlob(key, blob);
    },
    async getBlob(key) {
      const m = await mem.getBlob(key);
      if (m) return m;
      const r = await tryPrimary('read file', BIG, () => primary.getBlob(key));
      return r.ok ? r.v : null;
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
