/**
 * Client side of src/server/exportMediaStash.ts: a short-lived server copy of a queued export's
 * song, made only when this browser will not keep it (storage refused / full / stuck). Best effort:
 * any failure just means there is no server copy.
 */
import { getFirebaseIdToken } from '../../firebase';

const CHUNK = 8 * 1024 * 1024;
const MAX_BYTES = 400 * 1024 * 1024;

export function stashIdForKey(key: string): string | null {
  const m = /^in:(\d{1,12}):([a-f0-9]{32})$/.exec(key);
  return m ? `${m[1]}-${m[2]}` : null;
}

async function authHeader(): Promise<Record<string, string>> {
  try {
    const token = await getFirebaseIdToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

const uploads = new Map<string, Promise<boolean>>();

/** Uploads the file once per key (8 MB pieces). Resolves false when the server did not keep it. */
export function stashUpload(key: string, blob: Blob, fetchFn: typeof fetch = fetch): Promise<boolean> {
  const id = stashIdForKey(key);
  if (!id || blob.size === 0 || blob.size > MAX_BYTES || Number(id.split('-')[0]) !== blob.size) return Promise.resolve(false);
  const known = uploads.get(id);
  if (known) return known;
  const p = (async () => {
    try {
      const headers = await authHeader();
      let index = 0;
      for (let off = 0; off < blob.size; off += CHUNK, index++) {
        const piece = blob.slice(off, Math.min(blob.size, off + CHUNK));
        let ok = false;
        for (let attempt = 0; attempt < 3 && !ok; attempt++) {
          try {
            const r = await fetchFn(`/api/export-media/${id}/chunk?index=${index}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', ...headers }, body: piece });
            if (r.ok) {
              ok = true;
              const body = (await r.json().catch(() => null)) as { done?: boolean } | null;
              if (body?.done) return true;
            } else if (r.status < 500) {
              return false;
            }
          } catch {
            /* network blip: try this piece again */
          }
          if (!ok) await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
        }
        if (!ok) return false;
      }
      return false;
    } catch {
      return false;
    }
  })();
  uploads.set(id, p);
  void p.then((ok) => {
    if (!ok) uploads.delete(id);
  });
  return p;
}

/** The server's copy, or null. */
export async function stashFetch(key: string, fetchFn: typeof fetch = fetch): Promise<Blob | null> {
  const id = stashIdForKey(key);
  if (!id) return null;
  try {
    const pending = uploads.get(id);
    if (pending) await pending;
    const r = await fetchFn(`/api/export-media/${id}`, { cache: 'no-store' });
    if (!r.ok) return null;
    const b = await r.blob();
    return b.size === Number(id.split('-')[0]) ? b : null;
  } catch {
    return null;
  }
}
