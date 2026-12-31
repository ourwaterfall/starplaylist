import { ensurePlayableBlob, normalizePlaybackMime } from './audioMime';
import { forgetSessionMedia, hasSessionProjectMedia, rememberSessionMedia, sessionMedia } from './sessionMedia';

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
  const kept = sessionMedia(projectId, mediaId);
  if (kept) {
    const normalized = ensurePlayableBlob(kept, normalizePlaybackMime(kept.type));
    // A copy found only under `media:<id>` (not under the project) is the shared cache of what was
    // uploaded under that id, so the caller may need to check it still matches the server.
    return { blob: normalized.blob, mimeType: normalized.mimeType, fromMediaAlias: !hasSessionProjectMedia(projectId) };
  }
  let db: IDBDatabase | null = null;
  try {
    db = await openMediaDb();
    const readKey = (key: string) =>
      new Promise<StoredMediaRecord | null>((resolve, reject) => {
        const tx = db!.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve((req.result as StoredMediaRecord | undefined) || null);
        req.onerror = () => reject(req.error);
      });

    let record = await readKey(projectId);
    let fromMediaAlias = false;
    if ((!record || !record.blob || record.blob.size === 0) && mediaId) {
      // Shared copy of the file for that media id. It is only a cache of what was uploaded under
      // that id, so the caller may need to check it still matches the server before trusting it.
      record = await readKey(mediaCacheKey(mediaId));
      fromMediaAlias = Boolean(record);
    }
    if (!record || !record.blob || record.blob.size === 0) {
      return null;
    }

    const mimeType = normalizePlaybackMime(record.mimeType || record.blob.type);
    const normalized = ensurePlayableBlob(record.blob, mimeType);
    return { blob: normalized.blob, mimeType: normalized.mimeType, fromMediaAlias };
  } catch (err) {
    console.warn('[audioStore] Failed to read local audio blob:', err);
    return null;
  } finally {
    db?.close();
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
