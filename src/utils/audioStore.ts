import { ensurePlayableBlob, normalizePlaybackMime } from './audioMime';
import { forgetSessionMedia, rememberSessionMedia, sessionAliasMedia, sessionProjectMedia } from './sessionMedia';
import { resolveStoredMedia } from './mediaLookup';

const DB_NAME = 'cadence_media_store_v1';
const STORE_NAME = 'media_blobs';

interface StoredMediaRecord {
  blob: Blob;
  mimeType: string;
  savedAt: number;
}

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function mediaCacheKey(mediaId: string): string {
  return `media:${mediaId}`;
}

export async function saveLocalMediaBlob(
  projectId: string,
  blob: Blob,
  mimeType?: string,
  mediaId?: string
): Promise<boolean> {
  if (!blob || blob.size === 0) {
    console.warn('[audioStore] Refused to save empty media blob for', projectId);
    return false;
  }
  const normalized = ensurePlayableBlob(blob, mimeType || blob.type || undefined);
  // kept for this visit even when the browser refuses to store it (AI Studio's iframe, private
  // mode, full storage): a batch song's upload is deleted once its project is saved, and the export
  // queue reads the song from here
  rememberSessionMedia(projectId, normalized.blob, mediaId);
  const record: StoredMediaRecord = {
    blob: normalized.blob,
    mimeType: normalized.mimeType,
    savedAt: Date.now(),
  };

  let db: IDBDatabase | null = null;
  try {
    db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record, projectId);
      if (mediaId) {
        store.put(record, mediaCacheKey(mediaId));
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    });
    return true;
  } catch (err) {
    console.warn('[audioStore] Failed to persist local audio blob:', err);
    return false;
  } finally {
    db?.close();
  }
}

export async function loadLocalMediaBlob(
  projectId: string,
  mediaId?: string
): Promise<{ blob: Blob; mimeType: string; fromMediaAlias: boolean } | null> {
  // The project's own copy (this visit, then IndexedDB) always wins over the shared `media:<id>`
  // cache: several projects can carry one media id, and that cache only holds whichever song was
  // last saved under it. See utils/mediaLookup.ts.
  let db: IDBDatabase | null = null;
  let dbFailed = false;
  const readKey = async (key: string): Promise<StoredMediaRecord | null> => {
    if (dbFailed) return null;
    try {
      if (!db) db = await openMediaDb();
      const handle = db;
      return await new Promise<StoredMediaRecord | null>((resolve, reject) => {
        const tx = handle.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve((req.result as StoredMediaRecord | undefined) || null);
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      dbFailed = true;
      console.warn('[audioStore] Failed to read local audio blob:', err);
      return null;
    }
  };
  const fromSession = (blob: Blob | null) => (blob ? { blob, mimeType: normalizePlaybackMime(blob.type) } : null);
  try {
    const hit = await resolveStoredMedia({
      sessionProject: () => fromSession(sessionProjectMedia(projectId)),
      storedProject: () => readKey(projectId),
      sessionAlias: () => fromSession(sessionAliasMedia(mediaId)),
      storedAlias: () => (mediaId ? readKey(mediaCacheKey(mediaId)) : null),
    });
    if (!hit) return null;
    const mimeType = normalizePlaybackMime(hit.mimeType || hit.blob.type);
    const normalized = ensurePlayableBlob(hit.blob, mimeType);
    return { blob: normalized.blob, mimeType: normalized.mimeType, fromMediaAlias: hit.fromMediaAlias };
  } finally {
    (db as IDBDatabase | null)?.close();
  }
}

export async function listLocalMediaIds(): Promise<string[]> {
  let db: IDBDatabase | null = null;
  try {
    db = await openMediaDb();
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAllKeys();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    return keys.map((k) => String(k)).filter((k) => !k.startsWith('media:'));
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

export async function deleteLocalMediaBlob(projectId: string): Promise<void> {
  forgetSessionMedia(projectId);
  let db: IDBDatabase | null = null;
  try {
    db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(projectId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  } finally {
    db?.close();
  }
}
