import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { LyricStyleConfig } from '../types/studio';
import {
  MOTION_BLUR_DEFAULTS,
  MOTION_BLUR_WEIGHTINGS,
  accumulateFrame,
  motionBlurActive,
  motionBlurSettings,
  motionBlurTimes,
  motionBlurTrailKeep,
  motionBlurWeights,
  resolveFrame,
} from './motionBlur';
import { presetDefaults } from './styleSettings';
import { createDemoProject } from '../data/presets';

const st = (motionBlur: unknown) => ({ motionBlur }) as unknown as LyricStyleConfig;

test('settings: off by default; values clamped; broken values fall back', () => {
  assert.deepEqual(motionBlurSettings(null), MOTION_BLUR_DEFAULTS);
  assert.equal(MOTION_BLUR_DEFAULTS.enabled, false);
  assert.equal(motionBlurSettings(presetDefaults('ilham-v5')).enabled, false);
  const s = motionBlurSettings(st({ enabled: true, amount: 7, samples: 99.4, weighting: 'wobbly', preview: 'no' }));
  assert.equal(s.enabled, true);
  assert.equal(s.amount, 1);
  assert.equal(s.samples, 16);
  assert.equal(s.weighting, MOTION_BLUR_DEFAULTS.weighting);
  assert.equal(s.preview, true);
  assert.equal(motionBlurSettings(st({ enabled: 'yes' })).enabled, false);
  assert.equal(motionBlurSettings(st({ samples: 0 })).samples, 2);
  assert.equal(motionBlurActive(s, 30), true);
  assert.equal(motionBlurActive({ ...s, enabled: false }, 30), false);
  assert.equal(motionBlurActive(s, undefined), false, 'no fps (preview) = no sub-frames');
});

test('sub-frame times: oldest -> newest over the shutter, the last is the frame time, never < 0', () => {
  const ts = motionBlurTimes(2, 30, { amount: 0.5, samples: 5 });
  assert.equal(ts.length, 5);
  assert.equal(ts[4], 2);
  assert.ok(Math.abs(ts[0] - (2 - 0.5 / 30)) < 1e-12);
  for (let i = 1; i < ts.length; i++) assert.ok(ts[i] > ts[i - 1]);
  // amount 1 reaches the previous frame and no further, so time only ever moves forward frame to frame
  const full = motionBlurTimes(2, 30, { amount: 1, samples: 8 });
  assert.ok(Math.abs(full[0] - (2 - 1 / 30)) < 1e-12);
  assert.ok(motionBlurTimes(0, 30, { amount: 1, samples: 4 }).every((t) => t >= 0));
  assert.deepEqual(motionBlurTimes(1, 30, { amount: 1, samples: 1 }), [1]);
});

test('weights: sum to 1 for every weighting and size; shapes match blur (equal, gaussian newest-heavy, centred bell, pyramid, ramps)', () => {
  for (const [w] of MOTION_BLUR_WEIGHTINGS) {
    for (const n of [1, 2, 3, 4, 8, 12, 16]) {
      const ws = motionBlurWeights(n, w);
      assert.equal(ws.length, n);
      assert.ok(Math.abs(ws.reduce((a, b) => a + b, 0) - 1) < 1e-9, `${w} n=${n}`);
      assert.ok(ws.every((x) => x > 0), `${w} n=${n} all positive`);
    }
  }
  const eq = motionBlurWeights(4, 'equal');
  assert.ok(eq.every((x) => Math.abs(x - 0.25) < 1e-12));
  const g = motionBlurWeights(8, 'gaussian');
  for (let i = 1; i < 8; i++) assert.ok(g[i] > g[i - 1], 'gaussian: newer sub-frames weigh more');
  const gs = motionBlurWeights(9, 'gaussian_sym');
  assert.ok(gs[4] > gs[0] && Math.abs(gs[0] - gs[8]) < 1e-12, 'centred bell is symmetric');
  const py = motionBlurWeights(9, 'pyramid');
  assert.equal(Math.max(...py), py[4]);
  const asc = motionBlurWeights(4, 'ascending');
  assert.deepEqual(asc.map((x) => +(x * 10).toFixed(6)), [1, 2, 3, 4]);
  assert.deepEqual(motionBlurWeights(4, 'descending'), [...asc].reverse());
});

test('accumulate: an exact weighted average, rounded once', () => {
  const acc = new Float32Array(4);
  accumulateFrame(acc, new Uint8ClampedArray([0, 100, 255, 255]), 0.25);
  accumulateFrame(acc, new Uint8ClampedArray([200, 100, 0, 255]), 0.75);
  const out = new Uint8ClampedArray(4);
  resolveFrame(acc, out);
  assert.deepEqual([...out], [150, 100, 64, 255]);
});

test('preview trail: fades with time, none after a seek / pause gap', () => {
  const k1 = motionBlurTrailKeep({ amount: 0.5 }, 1 / 60);
  const k2 = motionBlurTrailKeep({ amount: 0.5 }, 1 / 30);
  assert.ok(k1 > k2 && k2 > 0 && k1 <= 0.85);
  assert.equal(motionBlurTrailKeep({ amount: 0.5 }, 0.5), 0, 'seek');
  assert.equal(motionBlurTrailKeep({ amount: 0.5 }, -0.1), 0, 'backwards');
  assert.ok(motionBlurTrailKeep({ amount: 1 }, 1 / 30) > k2, 'more amount = longer trail');
});

test('render: off costs nothing (no sub-frames); on draws `samples` sub-frames per export frame; a still frame stays the same (needs @napi-rs/canvas)', async (t) => {
  const req = createRequire(import.meta.url);
  let napi: { createCanvas: (w: number, h: number) => { getContext: (k: '2d') => CanvasRenderingContext2D } };
  try {
    napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
  } catch {
    t.skip('@napi-rs/canvas not installed (set CANVAS_MOD to run)');
    return;
  }
  const { renderLyricFrame, motionBlurStats } = await import('./canvasRenderer');
  const { setScratchCanvasFactory } = await import('./scratchCanvas');
  setScratchCanvasFactory((w, h) => napi.createCanvas(w, h) as never);
  try {
    const demo = createDemoProject();
    const W = 192;
    const H = 108;
    const draw = (style: LyricStyleConfig, time: number, mode: 'export' | 'preview' = 'export') => {
      const ctx = napi.createCanvas(W, H).getContext('2d');
      renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: time, durationSec: 30, title: '', artist: '', lyrics: demo.lyrics, style, timingOffsetMs: 0, fps: 30, renderQuality: mode } as never);
      return ctx.getImageData(0, 0, W, H).data;
    };
    const base = presetDefaults('ilham-v5');
    const before = motionBlurStats.subFrames;
    draw(base, 1.2);
    draw({ ...base, motionBlur: { enabled: false, samples: 16 } }, 1.2);
    draw({ ...base, motionBlur: { enabled: true } }, 1.2, 'preview');
    assert.equal(motionBlurStats.subFrames, before, 'off (or preview) renders no sub-frames');
    draw({ ...base, motionBlur: { enabled: true, samples: 6, amount: 1 } }, 1.2);
    assert.equal(motionBlurStats.subFrames - before, 6);
    // live preview while playing: the trail blends the last frame in (no sub-frames), and a seek resets it
    {
      const style = { ...base, motionBlur: { enabled: true, amount: 1 } } as LyricStyleConfig;
      const ctx = napi.createCanvas(W, H).getContext('2d');
      const frame = (time: number, playing: boolean) => {
        renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: time, durationSec: 30, title: '', artist: '', lyrics: demo.lyrics, style, timingOffsetMs: 0, renderQuality: 'preview', isPlaying: playing } as never);
        return ctx.getImageData(0, 0, W, H).data;
      };
      const sub0 = motionBlurStats.subFrames;
      frame(1.0, true);
      const trailed = frame(1.0 + 1 / 60, true);
      const sharp = frame(1.0 + 1 / 60, false);
      assert.equal(motionBlurStats.subFrames, sub0, 'the preview never renders sub-frames');
      assert.equal(trailed.length, sharp.length);
    }
    // with no lyrics on screen (before the first line) the frame does not move: blur changes nothing
    const firstStart = Math.min(...demo.lyrics.map((l) => l.start));
    if (firstStart > 0.3) {
      const a = draw(base, 0.05);
      const b = draw({ ...base, motionBlur: { enabled: true, samples: 8, amount: 1, weighting: 'equal' } }, 0.05);
      let maxDiff = 0;
      for (let i = 0; i < a.length; i++) maxDiff = Math.max(maxDiff, Math.abs(a[i] - b[i]));
      assert.ok(maxDiff <= 1, `still frame changed by ${maxDiff}`);
    }
  } finally {
    setScratchCanvasFactory(null);
  }
});
