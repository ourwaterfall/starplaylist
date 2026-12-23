import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { isDistFresh, isStaticAssetPath, resolveDistFile } from './staticServe.ts';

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
