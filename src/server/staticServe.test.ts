import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { isDistFresh, isStaticAssetPath, mountGzipStaticDist, resolveDistFile } from './staticServe.ts';

test('resolveDistFile blocks path traversal and malformed escapes', () => {
  const base = path.resolve('/tmp/sample-dist');
  assert.equal(resolveDistFile(base, '/assets/index.js'), path.join(base, 'assets/index.js'));
  assert.equal(resolveDistFile(base, '/../../etc/passwd'), null);
  assert.equal(resolveDistFile(base, '/%E0%A4%A'), null);
});

test('isDistFresh detects stale vs fresh dist builds', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-dist-test-'));
  try {
    const srcDir = path.join(dir, 'src');
    const distDir = path.join(dir, 'dist');
    fs.mkdirSync(srcDir);
    fs.mkdirSync(distDir);
    const srcFile = path.join(srcDir, 'App.tsx');
    const distIndex = path.join(distDir, 'index.html');

    fs.writeFileSync(srcFile, 'export {}');
    fs.writeFileSync(distIndex, '<!doctype html>');
    const now = Date.now() / 1000;
    fs.utimesSync(srcFile, now - 10, now - 10);
    fs.utimesSync(distIndex, now, now);
    assert.equal(isDistFresh(dir, distDir), true);

    fs.utimesSync(srcFile, now + 10, now + 10);
    assert.equal(isDistFresh(dir, distDir), false);

    // Public asset updates invalidate dist/, except chat screenshots under public/assets/aistudio
    fs.utimesSync(srcFile, now - 10, now - 10);
    assert.equal(isDistFresh(dir, distDir), true);
    const aistudioDir = path.join(dir, 'public/assets/aistudio');
    fs.mkdirSync(aistudioDir, { recursive: true });
    const shot = path.join(aistudioDir, 'shot.jpg');
    fs.writeFileSync(shot, 'img');
    fs.utimesSync(shot, now + 20, now + 20);
    assert.equal(isDistFresh(dir, distDir), true);
    const font = path.join(dir, 'public/font.woff2');
    fs.writeFileSync(font, 'font');
    fs.utimesSync(font, now + 20, now + 20);
    assert.equal(isDistFresh(dir, distDir), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('isStaticAssetPath keeps missing assets out of the SPA index.html fallback', () => {
  assert.equal(isStaticAssetPath('/assets/index-old.js'), true);
  assert.equal(isStaticAssetPath('/fonts/ui/missing.woff2'), true);
  assert.equal(isStaticAssetPath('/style-thumbs/missing.webp'), true);
  assert.equal(isStaticAssetPath('/src/main.tsx'), true);
  assert.equal(isStaticAssetPath('/'), false);
  assert.equal(isStaticAssetPath('/settings'), false);
  assert.equal(isStaticAssetPath('/editor/abc'), false);
});

async function withServer(app: express.Express, fn: (baseUrl: string) => Promise<void>): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('mountGzipStaticDist never leaks ENOENT when dist/index.html is transiently rebuilt or missing', async () => {
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-serve-test-'));
  const indexPath = path.join(distDir, 'index.html');
  fs.writeFileSync(indexPath, '<!doctype html><title>v1</title>');

  const app = express();
  const unhandledErrors: unknown[] = [];
  mountGzipStaticDist(app, distDir, { indexWaitMs: 180, indexPollMs: 15 });
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    unhandledErrors.push(err);
    res.status(500).send('error');
  });

  try {
    await withServer(app, async (baseUrl) => {
      // 1. Initial load warms cache
      const r1 = await fetch(`${baseUrl}/`);
      assert.equal(r1.status, 200);
      assert.match(await r1.text(), /<title>v1<\/title>/);

      // 2. Simulate vite build wiping dist/index.html and writing v2 50ms later
      fs.unlinkSync(indexPath);
      setTimeout(() => {
        fs.writeFileSync(indexPath, '<!doctype html><title>v2</title>');
      }, 50);
      const r2 = await fetch(`${baseUrl}/editor`);
      assert.equal(r2.status, 200);
      assert.match(await r2.text(), /<title>v2<\/title>/);

      // 3. Simulate dist/index.html missing longer than waitMs -> falls back to last cached copy (200)
      fs.unlinkSync(indexPath);
      const r3 = await fetch(`${baseUrl}/`);
      assert.equal(r3.status, 200);
      assert.match(await r3.text(), /<title>v2<\/title>/);
    });

    // 4. Fresh mount with no dist/index.html at all -> clean 503 with Retry-After, no ENOENT 500
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-empty-dist-'));
    try {
      const emptyApp = express();
      mountGzipStaticDist(emptyApp, emptyDir, { indexWaitMs: 40, indexPollMs: 10 });
      emptyApp.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        unhandledErrors.push(err);
        res.status(500).send('error');
      });
      await withServer(emptyApp, async (baseUrl) => {
        const r4 = await fetch(`${baseUrl}/`);
        assert.equal(r4.status, 503);
        assert.equal(r4.headers.get('retry-after'), '2');
      });
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }

    assert.equal(unhandledErrors.length, 0, 'no ENOENT should ever reach Express error middleware');
  } finally {
    fs.rmSync(distDir, { recursive: true, force: true });
  }
});

test('mountGzipStaticDist serves fonts and versioned style-thumbs with immutable caching', async () => {
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-cache-test-'));
  fs.mkdirSync(path.join(distDir, 'fonts'), { recursive: true });
  fs.mkdirSync(path.join(distDir, 'style-thumbs'), { recursive: true });
  fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html>');
  fs.writeFileSync(path.join(distDir, 'fonts', 'Sample.woff2'), 'wOF2sample');
  fs.writeFileSync(path.join(distDir, 'style-thumbs', 'demo.webp'), 'RIFFdemo');

  const app = express();
  mountGzipStaticDist(app, distDir);

  try {
    await withServer(app, async (baseUrl) => {
      const fontRes = await fetch(`${baseUrl}/fonts/Sample.woff2`);
      assert.equal(fontRes.status, 200);
      assert.equal(fontRes.headers.get('cache-control'), 'public, max-age=31536000, immutable');

      const thumbVerRes = await fetch(`${baseUrl}/style-thumbs/demo.webp?v=5`);
      assert.equal(thumbVerRes.status, 200);
      assert.equal(thumbVerRes.headers.get('cache-control'), 'public, max-age=31536000, immutable');

      const thumbUnverRes = await fetch(`${baseUrl}/style-thumbs/demo.webp`);
      assert.equal(thumbUnverRes.status, 200);
      assert.equal(thumbUnverRes.headers.get('cache-control'), 'public, max-age=604800');
    });
  } finally {
    fs.rmSync(distDir, { recursive: true, force: true });
  }
});
