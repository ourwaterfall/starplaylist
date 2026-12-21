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
  if (typeof indexedDB === 'undefined') return null;
  let dbP: Promise<IDBDatabase> | null = null;
  const db = () => {
    if (!dbP) {
      dbP = new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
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
