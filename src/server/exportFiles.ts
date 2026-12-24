/**
 * Short-lived download links for finished videos.
 *
 * Inside an embedding page (the AI Studio preview, a sandboxed iframe without `allow-downloads`)
 * the browser drops every download the app starts, and a blob: URL opened in a new tab is only
 * reachable from that frame. The finished video is uploaded here in pieces (phones and Cloud Run
 * cap one request at ~32 MB) and gets a real https link with `Content-Disposition: attachment`,
 * which works in a new tab, pasted into Chrome, or opened on another device.
 *
 * Files live on the server's disk for LINK_TTL_MS and are then deleted; ids are 128-bit random,
 * so a link is only known to whoever made it. Uploads need a signed-in user when `verifyUser` is set.
 */
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';

export const EXPORT_FILE_ID_RE = /^xf_[a-f0-9]{32}$/;
export const EXPORT_CHUNK_BYTES = 8 * 1024 * 1024;
export const EXPORT_FILE_MAX_BYTES = 1024 * 1024 * 1024;
export const LINK_TTL_MS = 6 * 60 * 60 * 1000;

export interface ExportFileOptions {
  dir?: string;
  /** Throws (with .status) when the caller may not upload. Omit to allow anyone (tests / no auth configured). */
  verifyUser?: (req: express.Request) => Promise<unknown>;
  now?: () => number;
}

interface Meta {
  id: string;
  name: string;
  type: string;
  size: number;
  received: number;
  chunks: number;
  done: boolean;
  createdAt: number;
}

/** A safe download name: letters, digits, dot, dash, underscore; keeps a video extension. */
export function safeExportName(name: unknown): string {
  const raw = typeof name === 'string' ? name : '';
  const base = raw.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^[-.]+/, '').slice(0, 120) || 'cadence-video.mp4';
  return /\.(mp4|webm|mov|m4v)$/i.test(base) ? base : `${base}.mp4`;
}

export function safeExportType(type: unknown): string {
  return typeof type === 'string' && /^video\/(mp4|webm|quicktime)(;[ a-z0-9=.,"-]*)?$/i.test(type) ? type.split(';')[0].toLowerCase() : 'video/mp4';
}

export function createExportFileRoutes(opts: ExportFileOptions = {}) {
  const dir = opts.dir ?? path.join(os.tmpdir(), 'cadence-export-links');
  const now = opts.now ?? (() => Date.now());
  const router = express.Router();
  const binOf = (id: string) => path.join(dir, `${id}.bin`);
  const metaOf = (id: string) => path.join(dir, `${id}.json`);
  const readMeta = async (id: string): Promise<Meta | null> => {
    if (!EXPORT_FILE_ID_RE.test(id)) return null;
    try {
      return JSON.parse(await fs.promises.readFile(metaOf(id), 'utf8')) as Meta;
    } catch {
      return null;
    }
  };
  const writeMeta = (m: Meta) => fs.promises.writeFile(metaOf(m.id), JSON.stringify(m));

  const sweep = async () => {
    try {
      for (const f of await fs.promises.readdir(dir)) {
        const p = path.join(dir, f);
        const st = await fs.promises.stat(p).catch(() => null);
        if (st && now() - st.mtimeMs > LINK_TTL_MS) await fs.promises.unlink(p).catch(() => undefined);
      }
    } catch {
      // nothing stored yet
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
      res.status(status).json({ error: err instanceof Error ? err.message : 'Sign in to make a download link.' });
      return false;
    }
  };

  // 1) start: { name, type, size } -> { id, chunkBytes }
  router.post('/api/export-file', express.json({ limit: '16kb' }), async (req, res) => {
    if (!(await auth(req, res))) return;
    const size = Number(req.body?.size);
    if (!Number.isFinite(size) || size <= 0 || size > EXPORT_FILE_MAX_BYTES) {
      res.status(400).json({ error: 'The video size is missing or too big for a download link (1 GB max).' });
      return;
    }
    await fs.promises.mkdir(dir, { recursive: true });
    void sweep();
    const id = `xf_${crypto.randomBytes(16).toString('hex')}`;
    const meta: Meta = { id, name: safeExportName(req.body?.name), type: safeExportType(req.body?.type), size, received: 0, chunks: 0, done: false, createdAt: now() };
    await fs.promises.writeFile(binOf(id), Buffer.alloc(0));
    await writeMeta(meta);
    res.status(201).json({ id, chunkBytes: EXPORT_CHUNK_BYTES });
  });

  // 2) chunks, in order: PUT /api/export-file/:id/chunk?index=n (raw bytes)
  router.put('/api/export-file/:id/chunk', express.raw({ type: () => true, limit: EXPORT_CHUNK_BYTES + 1024 }), async (req, res) => {
    if (!(await auth(req, res))) return;
    const meta = await readMeta(String(req.params.id));
    if (!meta || meta.done) {
      res.status(404).json({ error: 'This upload has expired. Make a new link.' });
      return;
    }
    const index = Number(req.query.index);
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (index === meta.chunks - 1 && body.length > 0) {
      // the previous answer was lost and the phone sent that piece again: already stored
      res.json({ received: meta.received });
      return;
    }
    if (index !== meta.chunks || body.length === 0 || meta.received + body.length > meta.size) {
      res.status(409).json({ error: `Unexpected piece ${index} (expected ${meta.chunks}).`, expected: meta.chunks, received: meta.received });
      return;
    }
    await fs.promises.appendFile(binOf(meta.id), body);
    meta.received += body.length;
    meta.chunks += 1;
    await writeMeta(meta);
    res.json({ received: meta.received });
  });

  // 3) finish -> { url }
  router.post('/api/export-file/:id/finish', async (req, res) => {
    if (!(await auth(req, res))) return;
    const meta = await readMeta(String(req.params.id));
    if (!meta) {
      res.status(404).json({ error: 'This upload has expired. Make a new link.' });
      return;
    }
    const st = await fs.promises.stat(binOf(meta.id)).catch(() => null);
    if (!st || st.size !== meta.size || meta.received !== meta.size) {
      res.status(409).json({ error: `The upload is incomplete (${st?.size ?? 0} of ${meta.size} bytes).` });
      return;
    }
    meta.done = true;
    await writeMeta(meta);
    res.json({ url: `/api/export-file/${meta.id}/${encodeURIComponent(meta.name)}`, expiresAt: meta.createdAt + LINK_TTL_MS });
  });

  // 4) download (no sign-in: the random id is the key). ?play=1 plays it in the tab instead.
  const serve = async (req: express.Request, res: express.Response, headOnly: boolean) => {
    const meta = await readMeta(String(req.params.id));
    if (!meta || !meta.done) {
      res.status(404).type('text/plain').send('This download link has expired. Export the video again in ourstarplaylist.');
      return;
    }
    const file = binOf(meta.id);
    const st = await fs.promises.stat(file).catch(() => null);
    if (!st) {
      res.status(404).type('text/plain').send('This download link has expired. Export the video again in ourstarplaylist.');
      return;
    }
    const play = req.query.play === '1';
    res.setHeader('Content-Type', meta.type);
    res.setHeader('Content-Disposition', `${play ? 'inline' : 'attachment'}; filename="${meta.name}"`);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const range = req.headers.range ? /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range).trim()) : null;
    if (range) {
      const start = range[1] ? Number(range[1]) : 0;
      const end = range[2] ? Math.min(st.size - 1, Number(range[2])) : st.size - 1;
      if (!(start <= end && start < st.size)) {
        res.status(416).setHeader('Content-Range', `bytes */${st.size}`).end();
        return;
      }
      res.status(206).setHeader('Content-Range', `bytes ${start}-${end}/${st.size}`);
      res.setHeader('Content-Length', String(end - start + 1));
      if (headOnly) return void res.end();
      fs.createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.setHeader('Content-Length', String(st.size));
    if (headOnly) return void res.end();
    fs.createReadStream(file).pipe(res);
  };
  router.get('/api/export-file/:id/:name', (req, res) => void serve(req, res, false));
  router.head('/api/export-file/:id/:name', (req, res) => void serve(req, res, true));

  return { router, dir, sweep };
}
