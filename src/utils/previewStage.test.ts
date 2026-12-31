import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

// The live editor preview draws every frame straight into the one visible Canvas 2D canvas (the
// original path, restored after PR #312's GPU compositor zoomed/cropped the preview and lost the
// corner symbols on phones). Keep it that way: no second canvas presented over the 2D one, no GPU
// preview module, no pixi.js dependency.
test('live preview draws into the single visible Canvas 2D canvas', () => {
  const src = read('../components/PreviewCanvas.tsx');
  // one <canvas> in the desktop layout and one in the phone layout, nothing appended at runtime
  assert.equal((src.match(/<canvas\b/g) ?? []).length, 2);
  assert.doesNotMatch(src, /pixi/i);
  assert.doesNotMatch(src, /appendChild|previewBackend/);
  // the frame goes into the canvas' own 2D context (or the governor's scratch canvas copied onto it)
  assert.match(src, /renderLyricFrame\(\{\s*\n\s*ctx: drawCtx,/);
  assert.match(src, /canvasExportRef\.current = canvasRef\.current;/);
});

test('no GPU preview stage module or pixi.js dependency ships', () => {
  assert.equal(existsSync(new URL('./pixiPreview.ts', import.meta.url)), false);
  assert.equal(existsSync(new URL('../../scripts/pixi-preview/smoke.mjs', import.meta.url)), false);
  const pkg = JSON.parse(read('../../package.json')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  assert.equal(pkg.dependencies?.['pixi.js'], undefined);
  assert.equal(pkg.devDependencies?.['pixi.js'], undefined);
});
