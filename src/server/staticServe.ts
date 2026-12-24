import express, { type Express, type Request, type Response, type Router } from 'express';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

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
 * True when `dist/index.html` exists and is at least as new as `src/`, `public/` (excluding chat
 * attachment uploads under `public/assets/aistudio`), `index.html`, `package.json`, and `vite.config.ts`.
 */
export function isDistFresh(rootDir: string, distPath: string): boolean {
  const indexHtml = path.join(distPath, 'index.html');
  if (!fs.existsSync(indexHtml)) return false;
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
}

/**
 * Rebuilds `dist/` automatically using Vite's programmatic API whenever `dist/` is missing or
 * stale (for example, right after pulling changes from GitHub). Keeps the server serving the
 * compact gzipped bundle instead of falling back to 200+ unbundled dev modules that trigger
 * reverse-proxy "Rate exceeded." errors.
 */
export async function ensureFreshDist(rootDir: string, distPath: string): Promise<boolean> {
  if (isDistFresh(rootDir, distPath)) return true;
  const started = Date.now();
  console.log('ourstarplaylist: rebuilding dist/ bundle after source update...');
  try {
    const { build } = await import('vite');
    await build({ root: rootDir, logLevel: 'warn' });
    clearGzipCache();
    const ok = fs.existsSync(path.join(distPath, 'index.html'));
    if (ok) console.log(`ourstarplaylist: dist/ rebuilt in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    return ok;
  } catch (err) {
    console.error('ourstarplaylist: automatic dist/ rebuild failed:', err instanceof Error ? err.message : err);
    return false;
  }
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
  res.sendFile(filePath);
}

/** True when a request path targets a static asset or dev-source directory that must 404 instead of falling back to index.html. */
export function isStaticAssetPath(reqPath: string): boolean {
  return /^\/(?:assets|fonts|style-thumbs|src)\//.test(reqPath);
}

/**
 * Serves a built `dist/` bundle with gzip compression on JS/CSS/HTML/SVG/JSON and long-lived
 * cache headers on hashed `/assets/*` and `/fonts/*` so mobile reloads stay tiny and avoid
 * tripping reverse-proxy request rate limits.
 */
export function mountGzipStaticDist(app: Express | Router, distPath: string): void {
  const router = express.Router();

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
        if (filePath.includes(`${path.sep}fonts${path.sep}`) || /\.(woff2?|png|jpe?g|webp|svg|ico)$/i.test(filePath)) {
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
    sendFileMaybeGzip(req, res, path.join(distPath, 'index.html'), 'no-cache, must-revalidate');
  });

  (app as Router).use(router);
}
