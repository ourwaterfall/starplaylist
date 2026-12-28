/**
 * ourplaylist v2 "Fire" (2026-12-27, Wensity SVG Fire rebuilt from its description: its source is a
 * paid Pro file): settings (the source's prop defaults, saved per style, off by default), colour modes,
 * the fuel (upward-facing edges at the Distance), the heat model (rises above the fuel, none below,
 * time-based), embers, the shader, and real frames with @napi-rs/canvas (set CANVAS_MOD; Canvas 2D
 * stand-in): only round the picked element, off = unchanged, seek-safe, preview == export.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { FIRE_DEFAULTS, sanitizeFire, edgeFxInvertHex } from './op2EdgeFx';
import { findPieces, traceEdgePiece } from './edgeShape';
import { fireColors, fireEmbers, fireFuel, fireHeat, fireRiseLen, fuelAt } from './fireFx';
import { FIRE_FS, FIRE_STEPS } from './fireGl';
import { OP2_DEFAULTS, ourplaylist2Settings } from './ourplaylist2Style';
import { op2EffectPreview } from './op2Preview';
import type { LyricLine, LyricStyleConfig } from '../types/studio';

test('Fire defaults are the source props (off until switched on, text picked, source flame colours)', () => {
  const f = FIRE_DEFAULTS;
  assert.deepEqual([f.intensity, f.rise, f.distortion, f.speed, f.paused], [0.92, 0.5, 0.72, 1, false]);
  assert.deepEqual([f.tip, f.body, f.core], ['#d8340f', '#ff7a1c', '#ffe7a8']);
  assert.equal(f.on, false);
  assert.equal(f.colors, 'custom');
  assert.deepEqual(OP2_DEFAULTS.fire.targets, ['text']);
  assert.equal(f.distance, 0.5);
});

test('Fire settings sanitise and save per style; the effect preview switches it on', () => {
  const s = sanitizeFire({ on: true, targets: ['corners', 'x', 'text'], intensity: 3, rise: -1, tip: 'red', colors: 'nope', quality: 'ultra', embers: 9 });
  assert.deepEqual(s.targets, ['text', 'corners']);
  assert.equal(s.intensity, 1);
  assert.equal(s.rise, 0.05);
  assert.equal(s.tip, FIRE_DEFAULTS.tip);
  assert.equal(s.colors, 'custom');
  assert.equal(s.quality, 'medium');
  assert.equal(s.embers, 3);
  const st = ourplaylist2Settings({ ourplaylist2: { v: 21, fire: { on: true, targets: ['symbol'], rise: 0.9 } } } as unknown as LyricStyleConfig);
  assert.equal(st.fire.on, true);
  assert.deepEqual(st.fire.targets, ['symbol']);
  assert.equal(st.fire.rise, 0.9);
  const old = ourplaylist2Settings({ ourplaylist2: { v: 19 } } as unknown as LyricStyleConfig);
  assert.equal(old.fire.on, false);
  assert.equal((op2EffectPreview('fire', { ...old, fire: { ...old.fire, targets: [] } }).patch.fire as { on: boolean; targets: string[] }).targets[0], 'text');
});

test('Fire colour modes: Custom keeps the stops, Custom inverted swaps them on inverted screens, Match ramps bg -> ink', () => {
  const dark = { ink: '#a6d8fa', bg: '#00314d', inverted: false };
  const light = { ink: '#00314d', bg: '#a6d8fa', inverted: true };
  const c = fireColors(FIRE_DEFAULTS, light);
  assert.deepEqual([c.tip, c.body, c.core], ['#d8340f', '#ff7a1c', '#ffe7a8']);
  const i = fireColors({ ...FIRE_DEFAULTS, colors: 'customInvert' }, light);
  assert.deepEqual([i.tip, i.core], [edgeFxInvertHex('#d8340f'), edgeFxInvertHex('#ffe7a8')]);
  assert.equal(fireColors({ ...FIRE_DEFAULTS, colors: 'customInvert' }, dark).tip, '#d8340f');
  const m = fireColors({ ...FIRE_DEFAULTS, colors: 'match' }, dark);
  assert.equal(m.core, '#a6d8fa');
  assert.equal(m.light, false);
  assert.equal(fireColors({ ...FIRE_DEFAULTS, colors: 'match' }, light).light, true);
});

/** A bar w x h (field) traced: its fuel + model helpers. */
function bar() {
  const w = 200;
  const h = 160;
  const a = new Uint8Array(w * h);
  for (let y = 100; y < 130; y++) for (let x = 40; x < 160; x++) a[y * w + x] = 255;
  const P = findPieces(a, w, h, 4, 3, 12);
  const shape = traceEdgePiece(a, w, h, P, P.pieces[0], 1, true)!;
  return { shape, top: 100 - shape.oy, bottom: 130 - shape.oy, left: 40 - shape.ox };
}

test('Fire fuel: the upward-facing edge burns, the sides barely, the bottom not; Distance moves it out', () => {
  const { shape, top, bottom, left } = bar();
  const fuel = fireFuel(shape, 0, 0.08);
  const W = shape.width;
  const H = shape.height;
  const cx = left + 60;
  let topMax = 0;
  let botMax = 0;
  for (let y = top - 4; y <= top + 2; y++) topMax = Math.max(topMax, fuelAt(fuel, W, H, cx, y));
  for (let y = bottom - 2; y <= bottom + 4; y++) botMax = Math.max(botMax, fuelAt(fuel, W, H, cx, y));
  assert.ok(topMax > 0.7, `top ${topMax}`);
  assert.ok(botMax < 0.1, `bottom ${botMax}`);
  assert.ok(fuelAt(fuel, W, H, cx, top + 15) < 0.01, 'none deep inside');
  // Distance 8: the band sits ~8 px above the top edge
  const far = fireFuel(shape, 8, 0.08);
  let peakY = 0;
  let peak = 0;
  for (let y = top - 16; y <= top + 2; y += 0.25) {
    const v = fuelAt(far, W, H, cx, y);
    if (v > peak) [peak, peakY] = [v, y];
  }
  assert.ok(Math.abs(top - peakY - 8) < 1.5, `distance peak at ${top - peakY}`);
});

test('Fire heat: flames above the burning edge, none below it; taller with rise; time-based; intensity 0 = none', () => {
  const { shape, top, bottom, left } = bar();
  const model = (o: Partial<Parameters<typeof fireHeat>[0]> = {}) => ({ fuel: fireFuel(shape, 0, 0.08), w: shape.width, h: shape.height, ox: 0, oy: 0, k: 1, rise: 40, tongue: 10, time: 1, intensity: 0.92, distortion: 0.72, seed: 3, steps: FIRE_STEPS, ...o });
  const col = (m: ReturnType<typeof model>, y: number) => {
    let s = 0;
    for (let x = left + 10; x < left + 110; x += 2) s += fireHeat(m, x, y);
    return s / 50;
  };
  const m = model();
  assert.ok(col(m, top - 3) > 0.3, `just above ${col(m, top - 3)}`);
  assert.ok(col(m, top - 3) > col(m, top - 30), 'cools as it rises');
  assert.equal(col(m, bottom + 12), 0, 'nothing below the element');
  // taller flames with a bigger rise
  assert.ok(col(model({ rise: 80 }), top - 30) > col(model({ rise: 20 }), top - 30) + 0.02);
  // the same time draws the same heat, another time other flames
  assert.equal(col(model(), top - 12), col(model(), top - 12));
  assert.notEqual(col(model({ time: 1.4 }), top - 12), col(model(), top - 12));
  assert.equal(col(model({ intensity: 0 }), top - 3), 0);
  // flame height follows the element: about as tall as it at rise 0.5, capped for big symbols
  assert.equal(fireRiseLen(0.5, 100, 260), 100);
  assert.equal(fireRiseLen(0.5, 250, 250), 150);
});

test('Fire embers: hashed by time (same time = same embers), rising, none when off', () => {
  const { shape } = bar();
  const fuel = fireFuel(shape, 0, 0.08);
  const at = (time: number, amount = 1) => fireEmbers({ shape, fuel, fuelKey: 'k', ox: 0, oy: 0, k: 1, time, rise: 40, tongue: 10, amount, intensity: 0.92, distortion: 0.72, salt: 5 });
  const a = at(3);
  assert.ok(a.length > 0);
  assert.deepEqual(a, at(3));
  assert.deepEqual(at(3, 0), []);
  const { top } = bar();
  for (const e of a) assert.ok(e.y <= top + shape.oy + 4, 'embers start on the top edge and rise');
});

test('Fire shader: raw WebGL2 GLSL ES 3.0, no libraries, dithered look-back over FIRE_STEPS', () => {
  assert.ok(FIRE_FS.startsWith('#version 300 es'));
  assert.ok(FIRE_FS.includes(`i < ${FIRE_STEPS}`));
  for (const u of ['tFuel', 'tField', 'tGlow', 'uRise', 'uDistortion', 'uIntensity', 'uTip', 'uBody', 'uCore', 'uLevel']) assert.ok(FIRE_FS.includes(u), u);
});

// ---- frames ----------------------------------------------------------------------------------------

type Napi = { createCanvas: (w: number, h: number) => { getContext: (k: '2d') => CanvasRenderingContext2D }; GlobalFonts?: { registerFromPath: (p: string, f: string) => void } };
const W = 270;
const H = 480;
const wd = (text: string, start: number, end: number) => ({ text, start, end });
const SONG = [
  { id: 'a', text: 'in the sun', start: 0.4, end: 2, words: [wd('in', 0.4, 0.7), wd('the', 0.7, 1), wd('sun', 1, 2)] },
  { id: 'b', text: 'AWAY', start: 2.1, end: 3.4, words: [wd('AWAY', 2.1, 3.4)] },
] as unknown as LyricLine[];

async function napiOrSkip(t: { skip: (m: string) => void }): Promise<Napi | null> {
  try {
    const napi = createRequire(import.meta.url)(process.env.CANVAS_MOD || '@napi-rs/canvas') as Napi;
    const F = new URL('../../public/fonts/', import.meta.url).pathname;
    napi.GlobalFonts?.registerFromPath(F + 'Onest-VF.woff2', 'Onest');
    napi.GlobalFonts?.registerFromPath(F + 'Anton-Regular.woff', 'Op2 Big');
    const { setScratchCanvasFactory } = await import('./scratchCanvas');
    setScratchCanvasFactory((w, h) => napi.createCanvas(w, h) as unknown as HTMLCanvasElement);
    return napi;
  } catch {
    t.skip('@napi-rs/canvas not installed (set CANVAS_MOD to run)');
    return null;
  }
}

async function frame(napi: Napi, patch: Record<string, unknown>, time: number, exporting = false): Promise<Uint8ClampedArray> {
  const { renderOurplaylist2Frame } = await import('./ourplaylist2Renderer');
  const { presetDefaults } = await import('./styleSettings');
  const style = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: { ...OP2_DEFAULTS, wmText: '@ourplaylist', decoOn: true, symbol: true, ...patch } } as unknown as LyricStyleConfig;
  const cv = napi.createCanvas(W, H);
  const ctx = cv.getContext('2d');
  renderOurplaylist2Frame({ ctx, width: W, height: H, timeSec: time, lyrics: SONG, style, durationSec: 4, exporting } as never);
  return ctx.getImageData(0, 0, W, H).data;
}

function diffBox(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  let n = 0;
  let x0 = W;
  let y0 = H;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (Math.abs(a[i] - b[i]) > 24 || Math.abs(a[i + 1] - b[i + 1]) > 24 || Math.abs(a[i + 2] - b[i + 2]) > 24) {
        n++;
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    }
  return { n, x0, y0, x1, y1 };
}

test('frames: Fire burns only round its element, rising; off / intensity 0 = unchanged; seek-safe; preview == export', async (t) => {
  const napi = await napiOrSkip(t);
  if (!napi) return;
  const T = 1.5;
  const base = await frame(napi, {}, T);
  assert.equal(diffBox(base, await frame(napi, { fire: { ...FIRE_DEFAULTS } }, T)).n, 0, 'off');
  assert.equal(diffBox(base, await frame(napi, { fire: { ...FIRE_DEFAULTS, on: true, intensity: 0 } }, T)).n, 0, 'intensity 0');
  const on = (targets: string[], o: Record<string, unknown> = {}) => ({ fire: { ...FIRE_DEFAULTS, on: true, targets, embers: 0, ...o } });
  const txt = diffBox(base, await frame(napi, on(['text']), T));
  assert.ok(txt.n > 30, `text fire drawn ${txt.n}`);
  assert.ok(txt.y0 > H * 0.2 && txt.y1 < H * 0.65, `text only ${JSON.stringify(txt)}`);
  const sym = diffBox(base, await frame(napi, on(['symbol']), T));
  assert.ok(sym.n > 5 && sym.y0 > H * 0.45, `symbol fire ${JSON.stringify(sym)}`);
  // a taller rise reaches higher above the text
  const tall = diffBox(base, await frame(napi, on(['text'], { rise: 1.4 }), T));
  assert.ok(tall.y0 < txt.y0, `taller ${tall.y0} < ${txt.y0}`);
  const all = on(['text', 'watermark', 'symbol', 'corners'], { embers: 1 });
  const a = await frame(napi, all, 3.0);
  await frame(napi, all, 0.9);
  assert.equal(diffBox(a, await frame(napi, all, 3.0)).n, 0, 'seek-safe');
  assert.equal(diffBox(a, await frame(napi, all, 3.0, true)).n, 0, 'preview == export');
  // the flames move with time; Freeze holds them
  assert.ok(diffBox(await frame(napi, on(['text']), 1.5), await frame(napi, on(['text']), 1.6)).n > 0);
  const still = { sweepOn: false, decoOn: false, symbol: false, spacingOn: false };
  const b1 = await frame(napi, still, 1.5);
  const b2 = await frame(napi, still, 1.55);
  if (diffBox(b1, b2).n === 0) {
    assert.equal(diffBox(await frame(napi, { ...still, ...on(['text'], { paused: true }) }, 1.5), await frame(napi, { ...still, ...on(['text'], { paused: true }) }, 1.55)).n, 0, 'freeze');
    assert.ok(diffBox(await frame(napi, { ...still, ...on(['text']) }, 1.5), await frame(napi, { ...still, ...on(['text']) }, 1.55)).n > 0, 'moving');
  } else t.diagnostic('the held line still moves between 1.5 and 1.55 s: Freeze check skipped');
});
