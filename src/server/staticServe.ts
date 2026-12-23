import express, { type Express, type Request, type Response } from 'express';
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
const STATIC_MEDIA_CACHE = 'public, max-age=86400';

function newestSourceMtimeMs(dir: string): number {
  let latest = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = newestSourceMtimeMs(full);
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
 * True when `dist/index.html` exists and is at least as new as `src/`, `index.html`,
 * `package.json`, and `vite.config.ts`.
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
    return distMtime >= Math.max(srcMtime, ...rootInputs);
  } catch {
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

function sendFileMaybeGzip(req: Request, res: Response, filePath: string, cacheControl: string): void {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = GZIP_TYPES[ext];
  res.setHeader('Cache-Control', cacheControl);
  if (contentType && /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))) {
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    const stream = fs.createReadStream(filePath).pipe(zlib.createGzip({ level: 6 }));
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    stream.pipe(res);
    return;
  }
  res.sendFile(filePath);
}

/** True when a request path targets a static asset directory that must 404 instead of falling back to index.html. */
export function isStaticAssetPath(reqPath: string): boolean {
  return /^\/(?:assets|fonts|style-thumbs)\//.test(reqPath);
}

/**
 * Serves a built `dist/` bundle with gzip compression on JS/CSS/HTML/SVG/JSON and long-lived
 * cache headers on hashed `/assets/*` and `/fonts/*` so mobile reloads stay tiny and avoid
 * tripping reverse-proxy request rate limits.
 */
export function mountGzipStaticDist(app: Express, distPath: string): void {
  app.get('/assets/*', (req, res, next) => {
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

  app.use(
    express.static(distPath, {
      index: false,
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}fonts${path.sep}`) || /\.(woff2?|png|jpe?g|webp|svg|ico)$/i.test(filePath)) {
          res.setHeader('Cache-Control', STATIC_MEDIA_CACHE);
        }
      },
    })
  );

  app.get('*', (req, res) => {
    if (isStaticAssetPath(req.path)) {
      res.status(404).setHeader('Cache-Control', 'no-store').type('text/plain').send('Asset not found.');
      return;
    }
    sendFileMaybeGzip(req, res, path.join(distPath, 'index.html'), 'no-cache, must-revalidate');
  });
}
