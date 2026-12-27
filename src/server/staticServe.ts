import express, { type Express, type Request, type Response, type Router } from 'express';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { DistBuilder, inputFingerprint, readStamp } from './distBuild.ts';

const GZIP_TYPES: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

const IMMUTABLE_ASSETS_CACHE = 'public, max-age=31536000, immutable';
const STATIC_MEDIA_CACHE = 'public, max-age=604800';

function newestSourceMtimeMs(dir: string, skipDirs: Set<string> = new Set()): number {
  let latest = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist' || skipDirs.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = newestSourceMtimeMs(full, skipDirs);
      if (sub > latest) latest = sub;
    } else if (!entry.name.includes('.test.')) {
      try {
        const m = fs.statSync(full).mtimeMs;
        if (m > latest) latest = m;
      } catch {
        /* ignore transient files */
      }
    }
  }
  return latest;
}

/**
 * True when `dist/` was built from the current sources. A build made by this server carries a
 * content fingerprint (`dist/.build-stamp.json`, see distBuild.ts), so touching a file never makes
 * it stale. A `dist/` without a stamp (built by hand or an older server) falls back to comparing
 * `dist/index.html`'s mtime with `src/`, `public/` (minus chat uploads under
 * `public/assets/aistudio`), `index.html`, `package.json`, and `vite.config.ts`.
 */
export function isDistFresh(rootDir: string, distPath: string): boolean {
  const indexHtml = path.join(distPath, 'index.html');
  if (!fs.existsSync(indexHtml)) return false;
  const stamp = readStamp(distPath);
  if (stamp) return stamp.fingerprint === inputFingerprint(rootDir);
  try {
    const distMtime = fs.statSync(indexHtml).mtimeMs;
    const rootInputs = ['index.html', 'package.json', 'vite.config.ts']
      .map((f) => path.resolve(rootDir, f))
      .filter((f) => fs.existsSync(f))
      .map((f) => fs.statSync(f).mtimeMs);
    const srcMtime = newestSourceMtimeMs(path.resolve(rootDir, 'src'));
    const publicMtime = newestSourceMtimeMs(path.resolve(rootDir, 'public'), new Set(['aistudio']));
    return distMtime >= Math.max(srcMtime, publicMtime, ...rootInputs);
  } catch {
    return false;
  }
}

/** Clears cached gzipped response buffers (called after rebuilding dist/). */
export function clearGzipCache(): void {
  gzipCache.clear();
  indexHtmlCache.clear();
}

const builders = new Map<string, DistBuilder>();

/** The one builder for this dist folder (single flight, lock, last-good fallback). */
export function distBuilderFor(rootDir: string, distPath: string): DistBuilder {
  const key = path.resolve(distPath);
  let b = builders.get(key);
  if (!b) {
    b = new DistBuilder({ rootDir, distPath });
    builders.set(key, b);
  }
  return b;
}

/**
 * Makes sure `dist/` holds a bundle built from the current sources (one build at a time, never
 * in a loop; see distBuild.ts). Resolves true when there is a bundle to serve: the fresh one, or
 * the last good one when this build failed. The server never falls back to Vite's 200+ unbundled
 * dev modules, which trip the AI Studio proxy's "Rate exceeded." limit.
 */
export async function ensureFreshDist(rootDir: string, distPath: string): Promise<boolean> {
  const result = await distBuilderFor(rootDir, distPath).ensure();
  if (result.built) clearGzipCache();
  return result.ok;
}

/** Resolves a request path inside `distPath`, returning null on traversal or malformed escapes. */
export function resolveDistFile(distPath: string, reqPath: string): string | null {
  let rel: string;
  try {
    rel = decodeURIComponent(reqPath).replace(/^\/+/, '');
  } catch {
    return null;
  }
  const base = path.resolve(distPath);
  const full = path.resolve(base, rel);
  if (!full.startsWith(base + path.sep)) return null;
  return full;
}

const gzipCache = new Map<string, { mtimeMs: number; size: number; body: Buffer; etag: string }>();

interface IndexHtmlEntry {
  mtimeMs: number;
  size: number;
  raw: Buffer;
  gzip: Buffer;
  etag: string;
}

const indexHtmlCache = new Map<string, IndexHtmlEntry>();

function readIndexHtml(indexPath: string): IndexHtmlEntry | null {
  try {
    const st = fs.statSync(indexPath);
    if (!st.isFile()) return null;
    const cached = indexHtmlCache.get(indexPath);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      return cached;
    }
    const raw = fs.readFileSync(indexPath);
    const gzip = zlib.gzipSync(raw, { level: 6 });
    const etag = `W/"${raw.length.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const entry: IndexHtmlEntry = { mtimeMs: st.mtimeMs, size: st.size, raw, gzip, etag };
    indexHtmlCache.set(indexPath, entry);
    return entry;
  } catch {
    return null;
  }
}

function sendIndexEntry(req: Request, res: Response, entry: IndexHtmlEntry): void {
  if (res.headersSent || res.writableEnded) return;
  res.setHeader('Content-Type', GZIP_TYPES['.html']);
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('ETag', entry.etag);
  if (req.headers['if-none-match'] === entry.etag) {
    res.status(304).end();
    return;
  }
  const wantsGzip = /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));
  if (wantsGzip) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', String(entry.gzip.length));
    res.end(entry.gzip);
  } else {
    res.setHeader('Content-Length', String(entry.raw.length));
    res.end(entry.raw);
  }
}

async function sendIndexHtmlResilient(
  req: Request,
  res: Response,
  indexPath: string,
  waitMs: number,
  pollMs: number
): Promise<void> {
  const immediate = readIndexHtml(indexPath);
  if (immediate) {
    sendIndexEntry(req, res, immediate);
    return;
  }

  // `vite build` empties `dist/` briefly while rewriting `dist/index.html` and hashed chunks.
  // Poll briefly so incoming requests receive the freshly built bundle instead of ENOENT 500.
  const deadline = Date.now() + Math.max(0, waitMs);
  while (Date.now() < deadline) {
    if (res.writableEnded || req.destroyed) return;
    await new Promise((r) => setTimeout(r, Math.max(10, pollMs)));
    const ready = readIndexHtml(indexPath);
    if (ready) {
      sendIndexEntry(req, res, ready);
      return;
    }
  }

  const fallback = indexHtmlCache.get(indexPath);
  if (fallback) {
    sendIndexEntry(req, res, fallback);
    return;
  }

  if (!res.headersSent && !res.writableEnded) {
    res
      .status(503)
      .setHeader('Cache-Control', 'no-store')
      .setHeader('Retry-After', '2')
      .type('text/html; charset=utf-8')
      .send('<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="2"><title>Updating studio…</title></head><body style="background:#0A0E15;color:#F2F7FC;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0"><p>Updating studio, refreshing automatically…</p></body></html>');
  }
}

function sendFileMaybeGzip(req: Request, res: Response, filePath: string, cacheControl: string): void {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = GZIP_TYPES[ext];
  res.setHeader('Cache-Control', cacheControl);
  if (contentType && /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))) {
    try {
      const st = fs.statSync(filePath);
      let entry = gzipCache.get(filePath);
      if (!entry || entry.mtimeMs !== st.mtimeMs || entry.size !== st.size) {
        const raw = fs.readFileSync(filePath);
        const body = zlib.gzipSync(raw, { level: 6 });
        const etag = `W/"${body.length.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
        if (gzipCache.size > 64) gzipCache.clear();
        entry = { mtimeMs: st.mtimeMs, size: st.size, body, etag };
        gzipCache.set(filePath, entry);
      }
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('ETag', entry.etag);
      if (req.headers['if-none-match'] === entry.etag) {
        res.status(304).end();
        return;
      }
      res.setHeader('Content-Length', String(entry.body.length));
      res.end(entry.body);
      return;
    } catch {
      /* fall back to sendFile below */
    }
  }
  res.sendFile(filePath, (err) => {
    if (!err) return;
    if (!res.headersSent) {
      res.status(404).setHeader('Cache-Control', 'no-store').type('text/plain').send('Asset not found.');
    } else if (!res.writableEnded) {
      res.end();
    }
  });
}

/** True when a request path targets a static asset or dev-source directory that must 404 instead of falling back to index.html. */
export function isStaticAssetPath(reqPath: string): boolean {
  return /^\/(?:assets|fonts|style-thumbs|src)\//.test(reqPath);
}

export interface StaticDistOptions {
  /** Maximum time to wait for `dist/index.html` if a rebuild temporarily cleared `dist/`. */
  indexWaitMs?: number;
  /** Polling interval while waiting for `dist/index.html`. */
  indexPollMs?: number;
}

/**
 * Serves a built `dist/` bundle with gzip compression on JS/CSS/HTML/SVG/JSON and long-lived
 * cache headers on hashed `/assets/*` and `/fonts/*` so mobile reloads stay tiny and avoid
 * tripping reverse-proxy request rate limits.
 */
export function mountGzipStaticDist(app: Express | Router, distPath: string, options: StaticDistOptions = {}): void {
  const router = express.Router();
  const indexPath = path.join(distPath, 'index.html');
  const indexWaitMs = options.indexWaitMs ?? 4500;
  const indexPollMs = options.indexPollMs ?? 100;

  // Pre-warm the in-memory index.html copy so a concurrent rebuild never causes an ENOENT crash.
  readIndexHtml(indexPath);

  router.get('/assets/*', (req, res, next) => {
    const filePath = resolveDistFile(distPath, req.path);
    if (!filePath) {
      res.status(400).type('text/plain').send('Invalid asset path.');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    if (!GZIP_TYPES[ext]) {
      next();
      return;
    }
    fs.stat(filePath, (err, st) => {
      if (err || !st.isFile()) {
        res.status(404).setHeader('Cache-Control', 'no-store').type('text/plain').send('Asset not found.');
        return;
      }
      sendFileMaybeGzip(req, res, filePath, IMMUTABLE_ASSETS_CACHE);
    });
  });

  router.use(
    express.static(distPath, {
      index: false,
      setHeaders: (res, filePath) => {
        const reqUrl = res.req?.url ?? '';
        const isFont = filePath.includes(`${path.sep}fonts${path.sep}`) || /\.(woff2?|ttf|otf)$/i.test(filePath);
        const isVersionedThumb = filePath.includes(`${path.sep}style-thumbs${path.sep}`) && /[?&]v=\d+/.test(reqUrl);
        if (isFont || isVersionedThumb) {
          res.setHeader('Cache-Control', IMMUTABLE_ASSETS_CACHE);
        } else if (/\.(png|jpe?g|webp|svg|ico)$/i.test(filePath)) {
          res.setHeader('Cache-Control', STATIC_MEDIA_CACHE);
        }
      },
    })
  );

  router.get('*', (req, res) => {
    if (isStaticAssetPath(req.path)) {
      res.status(404).setHeader('Cache-Control', 'no-store').type('text/plain').send('Asset not found.');
      return;
    }
    void sendIndexHtmlResilient(req, res, indexPath, indexWaitMs, indexPollMs);
  });

  (app as Router).use(router);
}
