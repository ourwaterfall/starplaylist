/**
 * A short-lived server copy of the song files queued exports need, used only when the browser will
 * not keep them (AI Studio's preview runs the app in a cross-site iframe, where IndexedDB can be
 * refused, full or stuck). The export queue uploads a song here when its own store refuses it, and
 * reads it back if the page's copy is gone (a reload, a "Retry"), so an export never fails with
 * "the song file is missing" while this copy lives.
 *
 * Files are named by their content fingerprint (`<size>-<first 32 hex of SHA-256 of the first and
 * last 256 KB>`, the queue's own key), which the server checks when the last piece arrives, so a
 * name can only ever hold that exact file. Each lives STASH_TTL_MS after its last use; the folder is
 * capped at STASH_MAX_TOTAL_BYTES (oldest dropped first).
 */
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';

export const STASH_ID_RE = /^(\d{1,12})-([a-f0-9]{32})$/;
export const STASH_CHUNK_BYTES = 8 * 1024 * 1024;
export const STASH_MAX_FILE_BYTES = 400 * 1024 * 1024;
export const STASH_MAX_TOTAL_BYTES = 3 * 1024 * 1024 * 1024;
export const STASH_TTL_MS = 6 * 60 * 60 * 1000;
const EDGE_BYTES = 256 * 1024;

export interface StashOptions {
  dir?: string;
  verifyUser?: (req: express.Request) => Promise<unknown>;
  now?: () => number;
  maxTotalBytes?: number;
}

/** The queue's key for a file (`in:<size>:<hex>`) as a stash id, or null. */
export function stashIdForKey(key: string): string | null {
  const m = /^in:(\d{1,12}):([a-f0-9]{32})$/.exec(key);
  return m ? `${m[1]}-${m[2]}` : null;
}

/** Same fingerprint the browser computes (queueStore.blobFingerprint), from a file on disk. */
export async function fileFingerprintHex(file: string, size: number): Promise<string> {
  const fh = await fs.promises.open(file, 'r');
  try {
    const headLen = Math.min(EDGE_BYTES, size);
    const head = Buffer.alloc(headLen);
    await fh.read(head, 0, headLen, 0);
    let tail = Buffer.alloc(0);
    if (size > EDGE_BYTES) {
      const start = Math.max(EDGE_BYTES, size - EDGE_BYTES);
      tail = Buffer.alloc(size - start);
      await fh.read(tail, 0, tail.length, start);
    }
    return crypto.createHash('sha256').update(Buffer.concat([head, tail])).digest('hex').slice(0, 32);
  } finally {
    await fh.close();
  }
}

export function createExportMediaStash(opts: StashOptions = {}) {
  const dir = opts.dir ?? path.join(os.tmpdir(), 'cadence-export-media');
  const now = opts.now ?? (() => Date.now());
  const maxTotal = opts.maxTotalBytes ?? STASH_MAX_TOTAL_BYTES;
  const router = express.Router();
  const binOf = (id: string) => path.join(dir, `${id}.bin`);
  const partOf = (id: string) => path.join(dir, `${id}.part`);

  const sweep = async () => {
    let entries: { p: string; size: number; mtime: number }[] = [];
    try {
      for (const f of await fs.promises.readdir(dir)) {
        const p = path.join(dir, f);
        const st = await fs.promises.stat(p).catch(() => null);
        if (!st) continue;
        if (now() - st.mtimeMs > STASH_TTL_MS) await fs.promises.unlink(p).catch(() => undefined);
        else entries.push({ p, size: st.size, mtime: st.mtimeMs });
      }
    } catch {
      return; // nothing stored yet
    }
    entries = entries.sort((a, b) => a.mtime - b.mtime);
    let total = entries.reduce((s, e) => s + e.size, 0);
    for (const e of entries) {
      if (total <= maxTotal) break;
      await fs.promises.unlink(e.p).catch(() => undefined);
      total -= e.size;
    }
  };
  const timer = setInterval(() => void sweep(), 20 * 60 * 1000);
  (timer as unknown as { unref?: () => void }).unref?.();

  const auth = async (req: express.Request, res: express.Response): Promise<boolean> => {
    if (!opts.verifyUser) return true;
    try {
      await opts.verifyUser(req);
      return true;
    } catch (err) {
      const status = err && typeof err === 'object' && 'status' in err ? Number((err as { status: number }).status) || 401 : 401;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Sign in first.' });
      return false;
    }
  };

  // PUT /api/export-media/:id/chunk?index=n (raw bytes, in order; index 0 starts over)
  router.put('/api/export-media/:id/chunk', express.raw({ type: () => true, limit: STASH_CHUNK_BYTES + 1024 }), async (req, res) => {
    if (!(await auth(req, res))) return;
    const id = String(req.params.id);
    const m = STASH_ID_RE.exec(id);
    const size = m ? Number(m[1]) : 0;
    if (!m || size <= 0 || size > STASH_MAX_FILE_BYTES) {
      res.status(400).json({ error: 'Bad file id or the file is too big to keep.' });
      return;
    }
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const index = Number(req.query.index);
    if (!Number.isInteger(index) || index < 0 || body.length === 0) {
      res.status(400).json({ error: 'Bad piece.' });
      return;
    }
    if (fs.existsSync(binOf(id))) {
      res.json({ received: size, done: true });
      return;
    }
    await fs.promises.mkdir(dir, { recursive: true });
    if (index === 0) {
      void sweep();
      await fs.promises.writeFile(partOf(id), Buffer.alloc(0));
    }
    const st = await fs.promises.stat(partOf(id)).catch(() => null);
    if (!st) {
      res.status(409).json({ error: 'Start again from the first piece.', expected: 0 });
      return;
    }
    const expectedOffset = index * STASH_CHUNK_BYTES;
    if (st.size !== expectedOffset || st.size + body.length > size) {
      res.status(409).json({ error: `Unexpected piece ${index}.`, received: st.size });
      return;
    }
    await fs.promises.appendFile(partOf(id), body);
    const received = st.size + body.length;
    if (received < size) {
      res.json({ received, done: false });
      return;
    }
    const hex = await fileFingerprintHex(partOf(id), size);
    if (hex !== m[2]) {
      await fs.promises.unlink(partOf(id)).catch(() => undefined);
      res.status(422).json({ error: 'The file does not match its id.' });
      return;
    }
    await fs.promises.rename(partOf(id), binOf(id));
    res.json({ received, done: true });
  });

  const serve = async (req: express.Request, res: express.Response, headOnly: boolean) => {
    const id = String(req.params.id);
    if (!STASH_ID_RE.test(id)) {
      res.status(404).json({ error: 'Not kept here.' });
      return;
    }
    const file = binOf(id);
    const st = await fs.promises.stat(file).catch(() => null);
    if (!st) {
      res.status(404).json({ error: 'Not kept here.' });
      return;
    }
    const t = new Date(now());
    await fs.promises.utimes(file, t, t).catch(() => undefined); // still in use: keep it longer
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(st.size));
    res.setHeader('Cache-Control', 'private, no-store');
    if (headOnly) return void res.end();
    fs.createReadStream(file).pipe(res);
  };
  router.get('/api/export-media/:id', (req, res) => void serve(req, res, false));
  router.head('/api/export-media/:id', (req, res) => void serve(req, res, true));

  return { router, dir, sweep };
}
