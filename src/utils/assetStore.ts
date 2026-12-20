/**
 * Local (IndexedDB) store for user assets that are too big for localStorage / Firestore:
 * background photos and uploaded fonts. Same approach as the audio/video media store, kept in its
 * own database so media listings are unaffected.
 */
const DB_NAME = 'cadence_asset_store_v1';
const STORE_NAME = 'assets';

export type AssetKind = 'photo' | 'font' | 'bgmedia';

export interface StoredAsset {
  id: string;
  kind: AssetKind;
  blob: Blob;
  name: string;
  mimeType: string;
  savedAt: number;
}

function openAssetDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function createAssetId(kind: AssetKind): string {
  const rnd = Math.random().toString(36).slice(2, 10);
  return `${kind}_${Date.now().toString(36)}_${rnd}`;
}

export async function saveAsset(asset: StoredAsset): Promise<boolean> {
  try {
    const db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(asset);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

export async function loadAsset(id: string): Promise<StoredAsset | null> {
  try {
    const db = await openAssetDb();
    const rec = await new Promise<StoredAsset | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as StoredAsset) || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rec;
  } catch {
    return null;
  }
}

export async function listAssets(kind: AssetKind): Promise<StoredAsset[]> {
  try {
    const db = await openAssetDb();
    const all = await new Promise<StoredAsset[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredAsset[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return all.filter((a) => a.kind === kind).sort((a, b) => a.savedAt - b.savedAt);
  } catch {
    return [];
  }
}

export async function deleteAsset(id: string): Promise<void> {
  try {
    const db = await openAssetDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}
