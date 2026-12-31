import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PIXI_INIT_TIMEOUT_MS, PIXI_PREVIEW_PREFERENCE, PixiPreviewStage } from './pixiPreview';

const root = path.resolve(import.meta.dirname, '..', '..');
const read = (...p: string[]) => fs.readFileSync(path.join(root, ...p), 'utf8');

test('Pixi preview attempts WebGPU then WebGL, with a bounded initialization time', () => {
  assert.deepEqual([...PIXI_PREVIEW_PREFERENCE], ['webgpu', 'webgl']);
  assert.deepEqual(PIXI_INIT_TIMEOUT_MS, { webgpu: 4000, webgl: 12000 });
  const src = read('src', 'utils', 'pixiPreview.ts');
  assert.match(src, /for \(const backend of PIXI_PREVIEW_PREFERENCE\)/);
  assert.match(src, /preference: \[backend\]/);
  assert.match(src, /autoStart: false/, 'the existing preview loop drives rendering');
});

test('Pixi preview fails safely without a browser (SSR and export workers)', async () => {
  await assert.rejects(() => PixiPreviewStage.create({ width: 320, height: 180 }), /requires a browser/);
});

test('editor preview uses the shared renderer and retains the Canvas 2D path', () => {
  const src = read('src', 'components', 'PreviewCanvas.tsx');
  assert.match(src, /PixiPreviewStage\.create\(/);
  assert.match(src, /renderLyricFrame\(\{\s*\.\.\.frame,\s*ctx: stage\.sourceCtx/);
  assert.match(src, /if \(canvas\.width !== shownW \|\| canvas\.height !== shownH\)/);
  assert.match(src, /ctx\.drawImage\(drawCtx\.canvas, 0, 0, shownW, shownH\)/);
  assert.match(src, /stage\.onLost\(/);
  assert.match(src, /computeAdaptivePreviewBudget\(/);
  assert.match(src, /getLivePreview\(now\)/);
  assert.match(src, /backdropVideo: bgVideo/);
  assert.match(src, /livePreview: true/);
  assert.match(src, /governorAfterFrame\(/);
});

test('export and shared rendering code do not import Pixi', () => {
  for (const file of ['src/utils/videoExport.ts', 'src/utils/canvasRenderer.ts', 'src/utils/deepGlow.ts', 'src/utils/fractalWarp.ts']) {
    assert.doesNotMatch(read(...file.split('/')), /pixiPreview|pixi\.js/, `${file} stays on the existing pipeline`);
  }
  const pkg = JSON.parse(read('package.json')) as { dependencies?: Record<string, string> };
  assert.match(pkg.dependencies?.['pixi.js'] ?? '', /^\^?8\./);
});
