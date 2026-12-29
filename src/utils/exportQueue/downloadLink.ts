/**
 * Client side of the download links (src/server/exportFiles.ts): uploads a finished video in 8 MB
 * pieces (one request stays under Cloud Run's ~32 MB limit and a flaky phone connection only
 * repeats one piece) and returns the https link the browser can download from anywhere.
 */

import { getFirebaseIdToken } from '../../firebase';
import { guardedFetch } from '../rateGuard';

async function authHeader(): Promise<Record<string, string>> {
  try {
    const token = await getFirebaseIdToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

async function readError(resp: Response, fallback: string): Promise<string> {
  const body = (await resp.json().catch(() => null)) as { error?: string } | null;
  if (body?.error) return body.error;
  if (resp.status === 404) return 'Download links are not available on this server yet.';
  if (resp.status === 401 || resp.status === 403) return 'Sign in to make a download link.';
  return `${fallback} (HTTP ${resp.status}).`;
}

export async function uploadForDownloadLink(file: File, onProgress?: (pct: number) => void): Promise<{ url: string; expiresAt: number }> {
  const headers = await authHeader();
  const start = await guardedFetch('/api/export-file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ name: file.name, type: file.type, size: file.size }),
  });
  if (!start.ok) throw new Error(await readError(start, 'Could not start the upload'));
  const { id, chunkBytes } = (await start.json()) as { id: string; chunkBytes: number };
  const step = Math.max(256 * 1024, Math.min(chunkBytes || 8 * 1024 * 1024, 8 * 1024 * 1024));
  let index = 0;
  for (let off = 0; off < file.size; off += step, index++) {
    const piece = file.slice(off, Math.min(file.size, off + step));
    let lastErr = '';
    let ok = false;
    for (let attempt = 0; attempt < 3 && !ok; attempt++) {
      try {
        const r = await guardedFetch(`/api/export-file/${encodeURIComponent(id)}/chunk?index=${index}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream', ...headers },
          body: piece,
        });
        if (r.ok) ok = true;
        else {
          lastErr = await readError(r, 'Upload failed');
          if (r.status < 500 && r.status !== 409) break;
        }
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
      }
      if (!ok) await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
    }
    if (!ok) throw new Error(lastErr || 'Upload failed.');
    onProgress?.(Math.min(99, Math.round(((off + piece.size) / file.size) * 100)));
  }
  const fin = await guardedFetch(`/api/export-file/${encodeURIComponent(id)}/finish`, { method: 'POST', headers });
  if (!fin.ok) throw new Error(await readError(fin, 'Could not finish the upload'));
  onProgress?.(100);
  return (await fin.json()) as { url: string; expiresAt: number };
}
