/**
 * ourplaylist v2 "Moving line" (2026-12-28): settings (off by default, saved per style), the pass
 * schedule (never two lines at once), the per-video seed (differs by song, Shuffle rerolls, the same in
 * the preview and the export), the path (comes on from outside the frame and leaves it), silky motion
 * (no speed jumps), the shader source, and real frames with @napi-rs/canvas (set CANVAS_MOD; Canvas 2D
 * stand-in): off = unchanged frame, on = a line, deterministic.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  MOVING_LINE_DEFAULTS,
  ML_PATTERNS,
  mlPassAt,
  mlLinePasses,
  mlPatternFor,
  mlRibbon,
  mlShape,
  mlState,
  mlVideoKey,
  mlVideoSeed,
  sanitizeMovingLine,
  type MovingLineSettings,
} from './movingLineFx';
import { ML_FS, ML_VS } from './movingLineGl';
import { OP2_DEFAULTS, ourplaylist2Settings } from './ourplaylist2Style';
import { op2EffectPreview } from './op2Preview';
import type { LyricLine, LyricStyleConfig } from '../types/studio';

const W = 360;
const H = 640;
const ON: MovingLineSettings = { ...MOVING_LINE_DEFAULTS, on: true };
const plan = { lines: Array.from({ length: 40 }, (_, i) => ({ start: 1 + i * 1.3 })) };

test('Moving line: off by default, sanitises, saved per style, the effect preview switches it on', () => {
  assert.equal(MOVING_LINE_DEFAULTS.on, false);
  assert.equal(OP2_DEFAULTS.movingLine.on, false);
  const s = sanitizeMovingLine({ on: true, material: 'lava', pattern: 'spiral', thickness: 99, opacity: -4, timing: 'line', color: 'red', layer: 'over', seed: 12.6 });
  assert.equal(s.material, MOVING_LINE_DEFAULTS.material);
  assert.equal(s.pattern, 'spiral');
  assert.equal(s.thickness, 16);
  assert.equal(s.opacity, 0);
  assert.equal(s.timing, 'line');
  assert.equal(s.color, MOVING_LINE_DEFAULTS.color);
  assert.equal(s.layer, 'over');
  assert.equal(s.seed, 13);
  const st = ourplaylist2Settings({ ourplaylist2: { v: 21, movingLine: { on: true, material: 'forcefield' } } } as unknown as LyricStyleConfig);
  assert.equal(st.movingLine.on, true);
  assert.equal(st.movingLine.material, 'forcefield');
  const old = ourplaylist2Settings({ ourplaylist2: { v: 19 } } as unknown as LyricStyleConfig);
  assert.equal(old.movingLine.on, false);
  const pv = op2EffectPreview('movingLine', old).patch.movingLine as MovingLineSettings;
  assert.equal(pv.on, true);
  assert.ok(pv.every <= 2.6);
});

test('one line at a time: passes never overlap (timer and lyric-line modes)', () => {
  for (const s of [ON, { ...ON, every: 1, speed: 0.25 }, { ...ON, timing: 'line' as const }, { ...ON, timing: 'line' as const, speed: 0.3 }]) {
    const seen: Array<{ k: number; start: number; dur: number }> = [];
    for (let t = 0; t < 60; t += 1 / 30) {
      const p = mlPassAt(s, plan, t);
      if (p && (!seen.length || seen[seen.length - 1].k !== p.k)) seen.push(p);
    }
    assert.ok(seen.length >= 5, `passes ${seen.length}`);
    for (let i = 1; i < seen.length; i++) assert.ok(seen[i].start >= seen[i - 1].start + seen[i - 1].dur - 1e-9, `overlap ${i}`);
  }
  const kept = mlLinePasses(plan, 2.6);
  assert.ok(kept.length < plan.lines.length, 'lines starting during a pass do not start another');
});

test('per-video seed: differs by song, Shuffle rerolls, and patterns / directions change pass to pass', () => {
  const a = mlVideoSeed('Song A|Artist', 0);
  const b = mlVideoSeed('Song B|Artist', 0);
  assert.notEqual(a, b);
  assert.notEqual(mlVideoSeed('Song A|Artist', 1), a);
  assert.equal(mlVideoSeed('Song A|Artist', 0), a);
  assert.equal(mlVideoKey('', '', [{ text: 'hello' }, { text: 'world' }]), 'hello/world');
  assert.equal(mlVideoKey('T', 'A', []), 'T|A');
  const pa = Array.from({ length: 8 }, (_, k) => mlPatternFor(ON, a, k));
  assert.deepEqual([...pa].sort(), [...ML_PATTERNS].sort(), 'every pattern once per 8 passes');
  const pb = Array.from({ length: 8 }, (_, k) => mlPatternFor(ON, b, k));
  assert.notDeepEqual(pa, pb);
  for (let k = 1; k < 24; k++) assert.notEqual(mlPatternFor(ON, a, k), mlPatternFor(ON, a, k - 1));
  const ang = (seed: number, k: number) => mlShape(ON, seed, k, W, H).angle;
  assert.ok(Math.abs(ang(a, 0) - ang(b, 0)) > 1e-3);
  assert.ok(Math.abs(((ang(a, 1) - ang(a, 0)) % (2 * Math.PI)) - 0) > 0.5);
  // a fixed pattern keeps its shape but still changes direction
  assert.equal(mlShape({ ...ON, pattern: 'wave' }, a, 3, W, H).pattern, 'wave');
});

test('deterministic: the same frame state every time (preview == export, any seek order)', () => {
  const seed = mlVideoSeed('x|y', 4);
  const times = [7.3, 1.2, 33.1, 7.3, 12.9, 1.2];
  const snap = (t: number) => {
    const st = mlState(ON, plan, t, W, H, seed);
    if (!st) return null;
    const rb = mlRibbon(st, ON, W, H, t, 400);
    return JSON.stringify([st.pass.k, st.head.toFixed(4), st.tail.toFixed(4), st.alpha.toFixed(4), rb ? Array.from(rb.x.slice(0, 20)).map((v) => v.toFixed(3)) : null]);
  };
  const first = times.map(snap);
  const again = times.map(snap);
  assert.deepEqual(first, again);
  assert.equal(first[0], first[3]);
});

test('each pass comes on screen from outside the frame (or draws on / fades in) and leaves it', () => {
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x <= W && y <= H;
  for (const seedKey of ['a', 'b', 'c']) {
    const seed = mlVideoSeed(seedKey, 0);
    for (let k = 0; k < 16; k++) {
      const start = 0.3 + k * 4;
      const p = mlPassAt(ON, plan, start + 0.001)!;
      assert.equal(p.k, k);
      const visible = (t: number) => {
        const st = mlState(ON, plan, t, W, H, seed);
        if (!st || st.alpha * (ON.opacity / 100) < 0.01) return 0;
        const rb = mlRibbon(st, ON, W, H, t, 400);
        if (!rb) return 0;
        let n = 0;
        for (let i = 0; i < rb.n; i++) if (rb.hw[i] > 0.05 && rb.v[i] > 0.02 && inside(rb.x[i], rb.y[i])) n++;
        return n;
      };
      // a frame into the pass: nothing on screen yet (or only a tiny drawn-on tip)
      assert.ok(visible(start + 0.005) <= 3, `pass ${k} on screen at its start`);
      // mid pass: on screen
      let mid = 0;
      for (let f = 0.25; f <= 0.6; f += 0.05) mid = Math.max(mid, visible(start + p.dur * f));
      assert.ok(mid > 10, `pass ${k} (${mlShape(ON, seed, k, W, H).pattern}) never on screen`);
      // the end of the pass: gone (off the frame, faded, dissolved or shrunk to nothing)
      assert.ok(visible(start + p.dur - 0.004) <= 2, `pass ${k} still on screen at its end (${mlShape(ON, seed, k, W, H).exit})`);
      assert.equal(mlPassAt(ON, plan, start + p.dur + 0.01), null);
    }
  }
});

test('silky motion: the head moves without speed jumps (arc-length step, smooth easing)', () => {
  const seed = mlVideoSeed('smooth', 0);
  for (const pattern of ML_PATTERNS) {
    const s = { ...ON, pattern, exit: 'slide' as const, entry: 'slide' as const };
    const p = mlPassAt(s, plan, 4.31)!;
    const heads: number[] = [];
    for (let f = 0; f <= 60; f++) heads.push(mlState(s, plan, p.start + (p.dur * f) / 61, W, H, seed)!.head);
    const v = heads.slice(1).map((h, i) => h - heads[i]);
    const vmax = Math.max(...v);
    for (let i = 1; i < v.length; i++) assert.ok(Math.abs(v[i] - v[i - 1]) < vmax * 0.12, `${pattern} speed jump at ${i}`);
    // the arc-length samples are evenly spaced
    const sh = mlShape(s, seed, p.k, W, H);
    for (let i = 1; i < sh.n; i += 7) {
      const d = Math.hypot(sh.pts[i * 2] - sh.pts[i * 2 - 2], sh.pts[i * 2 + 1] - sh.pts[i * 2 - 1]);
      assert.ok(d <= sh.step * 1.01 + 1e-6, `${pattern} step ${d}`);
    }
  }
});

test('shader source: all four materials, MAX-safe premultiplied output', () => {
  assert.match(ML_VS, /aRib/);
  for (const k of ['uMat < 0.5', 'uMat < 1.5', 'uMat < 2.5', 'fragColor = vec4(col * a, a)']) assert.ok(ML_FS.includes(k), k);
});

// ---- real frames (Canvas 2D stand-in; set CANVAS_MOD to @napi-rs/canvas) ----------------------------

type Napi = { createCanvas: (w: number, h: number) => { getContext: (k: '2d') => CanvasRenderingContext2D }; GlobalFonts?: { registerFromPath: (p: string, n: string) => void } };

async function napiOrSkip(t: { skip: (m: string) => void }): Promise<Napi | null> {
  try {
    const napi = createRequire(import.meta.url)(process.env.CANVAS_MOD || '@napi-rs/canvas') as Napi;
    const F = new URL('../../public/fonts/', import.meta.url).pathname;
    napi.GlobalFonts?.registerFromPath(F + 'Onest-VF.woff2', 'Onest');
    const { setScratchCanvasFactory } = await import('./scratchCanvas');
    setScratchCanvasFactory((w, h) => napi.createCanvas(w, h) as unknown as HTMLCanvasElement);
    return napi;
  } catch {
    t.skip('@napi-rs/canvas not installed (set CANVAS_MOD to run)');
    return null;
  }
}

const SONG: LyricLine[] = [
  { id: 'a', text: 'you know me', start: 0.2, end: 3.5, words: [{ text: 'you', start: 0.2, end: 0.6 }, { text: 'know', start: 0.6, end: 1.2 }, { text: 'me', start: 1.2, end: 3.5 }] },
  { id: 'b', text: 'so good', start: 3.6, end: 8, words: [{ text: 'so', start: 3.6, end: 4 }, { text: 'good', start: 4, end: 8 }] },
] as LyricLine[];

async function frame(napi: Napi, ml: Partial<MovingLineSettings> | null, time: number, videoKey = 'Song|Artist', exporting = false): Promise<Uint8ClampedArray> {
  const { renderOurplaylist2Frame } = await import('./ourplaylist2Renderer');
  const { presetDefaults } = await import('./styleSettings');
  const style = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: { ...OP2_DEFAULTS, ...(ml ? { movingLine: { ...MOVING_LINE_DEFAULTS, ...ml } } : {}) } } as unknown as LyricStyleConfig;
  const cv = napi.createCanvas(W, H);
  const ctx = cv.getContext('2d');
  renderOurplaylist2Frame({ ctx, width: W, height: H, timeSec: time, lyrics: SONG, style, durationSec: 8, exporting, videoKey } as never);
  return ctx.getImageData(0, 0, W, H).data;
}
const diff = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) n++;
  return n;
};

test('frames: off = the unchanged frame; on = a line, the same in preview and export, different per song', async (t) => {
  const napi = await napiOrSkip(t);
  if (!napi) return;
  const time = 1.6;
  const base = await frame(napi, null, time);
  assert.equal(diff(base, await frame(napi, { on: false, material: 'fluid' }, time)), 0, 'off draws nothing');
  for (const material of ['plain', 'glow', 'forcefield', 'fluid'] as const) {
    const on = await frame(napi, { on: true, material, pattern: 'sweep', entry: 'slide', exit: 'slide' }, time);
    assert.ok(diff(base, on) > 150, `${material} draws a line`);
    assert.equal(diff(on, await frame(napi, { on: true, material, pattern: 'sweep', entry: 'slide', exit: 'slide' }, time, 'Song|Artist', true)), 0, `${material} preview == export`);
  }
  const a = await frame(napi, { on: true }, time, 'Song A|X');
  const b = await frame(napi, { on: true }, time, 'Song B|Y');
  assert.ok(diff(a, b) > 100, 'another song draws another line');
  // between passes (timer mode, after the pass ends): nothing
  assert.equal(diff(await frame(napi, null, 3.9), await frame(napi, { on: true }, 3.9)), 0);
});
