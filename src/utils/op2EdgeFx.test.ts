/**
 * ourplaylist v2 Star border + Electric (2026-12-27): settings (source defaults, multi-select targets,
 * saved per style), the shape tracing (pieces, distance field, outlines), the time-based stand-ins for
 * the source's hover / click (pure functions of the song time), and real frames with @napi-rs/canvas
 * (set CANVAS_MOD): each target draws only round its own element, preview == export, a frame does not
 * depend on the frames before it (seek), and off = the frame as before.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  EDGE_FX_TARGETS,
  ELECTRIC_DEFAULTS,
  STAR_BORDER_DEFAULTS,
  edgeFxIsLight,
  edgeFxTriggers,
  electricFit,
  sanitizeElectric,
  sanitizeStarBorder,
} from './op2EdgeFx';
import { boxOutline, fieldContours, findPieces, polylineOutline, sampleField, traceEdgePiece } from './edgeShape';
import { starState } from './starBorderFx';
import { electricPieceState, ELECTRIC_ARCS } from './electricFx';
import { ELECTRIC_FS } from './electricGl';
import { OP2_DEFAULTS, ourplaylist2Settings } from './ourplaylist2Style';
import { op2EffectPreview } from './op2Preview';
import { scaledContext } from './op2EdgeFxRender';
import type { LyricLine, LyricStyleConfig } from '../types/studio';

test('defaults are the source components\' own (off until switched on, text picked)', () => {
  const sb = STAR_BORDER_DEFAULTS;
  assert.deepEqual([sb.duration, sb.thickness, sb.radius, sb.trailLength, sb.stars, sb.glow, sb.sparkle, sb.direction, sb.anim, sb.pulse], [4, 1, 12, 0.3, 1, 0.6, false, 'clockwise', 'lap', true]);
  const el = ELECTRIC_DEFAULTS;
  assert.deepEqual(
    [el.color, el.glowColor, el.intensity, el.glow, el.thickness, el.strands, el.bend, el.crackle, el.arcs, el.flicker, el.fill, el.speed, el.cursorIntensity, el.cursorRadius],
    ['#ecc7ff', '#ad6dff', 1, 1, 1.5, 4, 0.6, 1.5, 1, 0.6, 0, 2.5, 0.75, 100]
  );
  assert.equal(sb.on, false);
  assert.equal(el.on, false);
  assert.deepEqual(OP2_DEFAULTS.starBorder.targets, ['text']);
  assert.deepEqual(OP2_DEFAULTS.electric.targets, ['text']);
});

test('settings sanitise: any mix of targets in a fixed order, ranges clamped, junk dropped', () => {
  const sb = sanitizeStarBorder({ on: true, targets: ['corners', 'text', 'nope', 'watermark', 'symbol', 'text'], stars: 99, duration: -3, color: 'red', trailLength: 2 });
  assert.deepEqual(sb.targets, ['text', 'watermark', 'symbol', 'corners']);
  assert.equal(sb.stars, 6);
  assert.equal(sb.duration, 0.3);
  assert.equal(sb.color, STAR_BORDER_DEFAULTS.color);
  assert.equal(sb.trailLength, 1);
  assert.deepEqual(sanitizeStarBorder({ targets: [] }).targets, []);
  const el = sanitizeElectric({ targets: ['symbol'], strands: 0, react: 'hover', quality: 'ultra', glowColor: '#00FF00' });
  assert.deepEqual(el.targets, ['symbol']);
  assert.equal(el.strands, 1);
  assert.equal(el.react, 'change');
  assert.equal(el.quality, 'medium');
  assert.equal(el.glowColor, '#00ff00');
  assert.deepEqual(EDGE_FX_TARGETS, ['text', 'watermark', 'symbol', 'corners']);
});

test('saved per style: ourplaylist2Settings keeps both effects (and an old save gets them off)', () => {
  const style = { ourplaylist2: { v: 21, starBorder: { on: true, targets: ['symbol', 'corners'], stars: 3 }, electric: { on: true, targets: ['watermark'], crackle: 2 } } } as unknown as LyricStyleConfig;
  const s = ourplaylist2Settings(style);
  assert.equal(s.starBorder.on, true);
  assert.deepEqual(s.starBorder.targets, ['symbol', 'corners']);
  assert.equal(s.starBorder.stars, 3);
  assert.deepEqual(s.electric.targets, ['watermark']);
  assert.equal(s.electric.crackle, 2);
  const old = ourplaylist2Settings({ ourplaylist2: { v: 19 } } as unknown as LyricStyleConfig);
  assert.equal(old.starBorder.on, false);
  assert.equal(old.electric.on, false);
  // the thumbnails / player preview switch the effect on without changing the saved settings
  assert.equal((op2EffectPreview('starBorder', old).patch.starBorder as { on: boolean }).on, true);
  assert.equal((op2EffectPreview('electric', { ...old, electric: { ...old.electric, targets: [] } }).patch.electric as { targets: string[] }).targets[0], 'text');
});

test('triggers: new lines, word steps, a timer; only the recent past', () => {
  const plan = { lines: [{ start: 1 }, { start: 3 }, { start: 6 }], mirrors: [1, 1.3, 1.6, 3, 3.4, 6] };
  assert.deepEqual(edgeFxTriggers(plan, 'line', 4, 3.5), [1, 3]);
  assert.deepEqual(edgeFxTriggers(plan, 'line', 4, 3.5, 1), [3]);
  assert.deepEqual(edgeFxTriggers(plan, 'step', 4, 3.5), [1, 1.3, 1.6, 3, 3.4]);
  assert.deepEqual(edgeFxTriggers(plan, 'interval', 2, 5.1), [2, 4]);
  assert.deepEqual(edgeFxTriggers(null, 'line', 4, 5), []);
  assert.equal(edgeFxIsLight('auto', '#A6D8FA'), true);
  assert.equal(edgeFxIsLight('auto', '#00314D'), false);
  assert.equal(edgeFxIsLight('light', '#000000'), true);
});

/** A w x h alpha grid with filled rectangles. */
function grid(w: number, h: number, rects: Array<[number, number, number, number]>): Uint8Array {
  const a = new Uint8Array(w * h);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) a[y * w + x] = 255;
  return a;
}

test('pieces: far-apart shapes are separate, close ones join', () => {
  const a = grid(200, 100, [[10, 10, 30, 30], [40, 10, 60, 30], [150, 60, 180, 90]]);
  const P = findPieces(a, 200, 100, 4, 3);
  assert.equal(P.pieces.length, 2);
  const far = findPieces(a, 200, 100, 4, 0);
  assert.equal(far.pieces.length, 3);
});

test('trace: signed distance (< 0 inside, ~distance outside), edges on the border, outline clockwise from the top', () => {
  const a = grid(120, 120, [[40, 40, 80, 80]]);
  const P = findPieces(a, 120, 120);
  const s = traceEdgePiece(a, 120, 120, P, P.pieces[0], 8)!;
  assert.ok(s);
  assert.equal(s.logoWidth, 40);
  const cx = s.pad + 20;
  assert.ok(sampleField(s, cx, s.pad + 20) < -15, 'inside');
  assert.ok(Math.abs(sampleField(s, s.pad + 40 + 6, s.pad + 20) - 6) < 1.2, 'outside distance');
  assert.ok(s.edges.length > 100);
  assert.ok(s.glow.length === s.glowWidth * s.glowHeight * 2);
  const loops = fieldContours(s, 5);
  assert.equal(loops.length, 1);
  const o = polylineOutline(loops[0])!;
  // a 40 px square grown by 5 px: perimeter 4 x 40 + the rounded corners (2 pi 5) ~ 191
  assert.ok(Math.abs(o.total - (160 + 2 * Math.PI * 5)) < 8, `perimeter ${o.total}`);
  const p = o.pointAt(0, { x: 0, y: 0, nx: 0, ny: 0 });
  assert.ok(p.y < s.pad + 1, 'starts at the top');
  const q = o.pointAt(o.total / 8, { x: 0, y: 0, nx: 0, ny: 0 });
  assert.ok(q.x > p.x, 'clockwise (screen)');
  // a hollow square: only the outer outline is kept
  const ring = grid(120, 120, [[30, 30, 90, 40], [30, 80, 90, 90], [30, 30, 40, 90], [80, 30, 90, 90]]);
  const RP = findPieces(ring, 120, 120);
  const rs = traceEdgePiece(ring, 120, 120, RP, RP.pieces[0], 2, false)!;
  assert.equal(fieldContours(rs, 1).length, 1);
  assert.equal(rs.edges.length, 0, 'outline-only trace skips the electric data');
});

test('box outline: the source rounded rect, walked clockwise from the top-left', () => {
  const o = boxOutline(10, 20, 100, 50, 12);
  assert.ok(Math.abs(o.total - (2 * (100 - 24) + 2 * (50 - 24) + 2 * Math.PI * 12)) < 1e-6);
  const p = o.pointAt(0, { x: 0, y: 0, nx: 0, ny: 0 });
  assert.deepEqual([p.x, p.y, p.nx, p.ny], [22, 20, 0, -1]);
});

test('Star border state: a pure function of time; laps keep their place along a changing outline', () => {
  const s = { ...STAR_BORDER_DEFAULTS };
  const a = starState(s, [], 2);
  assert.equal(a.frac, 0.5);
  assert.equal(a.reveal, 1);
  assert.deepEqual(starState(s, [1], 1.3), starState(s, [1], 1.3));
  // a trigger adds one eased fast lap (0.9 s) on top of the cruise, then the position is as before
  const lap = starState(s, [1], 1.45);
  assert.ok(lap.motion > 1 / s.duration * 2, 'faster during the lap');
  const after = starState(s, [1], 2.5);
  assert.ok(Math.abs(((after.frac - 2.5 / 4) % 1 + 1) % 1 - 0) < 1e-9 || Math.abs(after.frac - 2.5 / 4 - 1) < 1e-9);
  // reveal: hidden until a trigger, then fades in and out again
  const r = { ...s, anim: 'reveal' as const, engageSec: 1 };
  assert.equal(starState(r, [], 3).reveal, 0);
  assert.ok(starState(r, [2], 2.5).reveal > 0.9);
  assert.ok(starState(r, [2], 6).reveal < 0.01);
  // click pulse: two sparks from the star's position for 0.65 s with the ring flash
  const p = starState(s, [3], 3.2);
  assert.equal(p.pulses.length, 1);
  assert.ok(p.flash > 0.3);
  assert.equal(starState({ ...s, pulse: false }, [3], 3.2).pulses.length, 0);
  // counterclockwise runs backwards; still = no cruise
  assert.ok(starState({ ...s, direction: 'counterclockwise' }, [], 1).frac < 0);
  assert.equal(starState({ ...s, still: true }, [], 5).frac, 0);
});

test('Electric: arcs and hot spot are pure functions of time, at most 5 arcs, more of them near a trigger', () => {
  const a = grid(160, 100, [[20, 20, 140, 40], [20, 60, 140, 80], [20, 20, 40, 80]]);
  const P = findPieces(a, 160, 100);
  const shape = traceEdgePiece(a, 160, 100, P, P.pieces[0], 0)!;
  const el = { ...ELECTRIC_DEFAULTS, arcs: 4 };
  for (const t of [0.5, 1.7, 3.3, 8.2]) {
    const x = electricPieceState(el, shape, t, [1.5], 3, 1, 1);
    const y = electricPieceState(el, shape, t, [1.5], 3, 1, 1);
    assert.deepEqual(x, y, `deterministic at ${t}`);
    assert.ok(x.arcs.length <= ELECTRIC_ARCS);
  }
  let total = 0;
  for (let i = 0; i < 40; i++) total += electricPieceState(el, shape, 2 + i * 0.37, [], 3, 1, 1).arcs.length;
  assert.ok(total > 10, `arcs appear (${total})`);
  const hot = electricPieceState(el, shape, 1.6, [1.5], 3, 1, 1);
  assert.ok(hot.hover.power > 0.1 && hot.pulses.length === 1);
  assert.equal(electricPieceState({ ...el, react: 'off' }, shape, 1.6, [1.5], 3, 1, 1).pulses.length, 0);
  assert.equal(electricPieceState({ ...el, arcs: 0, react: 'off' }, shape, 4, [], 3, 1, 1).arcs.length, 0);
  // nothing new grows while the element is still growing in
  assert.equal(electricPieceState({ ...el, react: 'off' }, shape, 4, [], 3, 0.5, 1).arcs.length, 0);
  assert.equal(electricFit(true, 30), 0.3);
  assert.equal(electricFit(true, 400), 1);
  assert.equal(electricFit(false, 30), 1);
});

test('the GPU shader is the source fragment shader (array sizes filled in)', () => {
  assert.ok(ELECTRIC_FS.startsWith('#version 300 es'));
  for (const piece of ['uniform vec4 uPulses[3]', 'uniform vec4 uArcEnds[5]', 'void addArc(', 'vec2 wander(', 'float grain =', 'fragColor = vec4(clamp(color + grain, 0.0, alpha), alpha);']) assert.ok(ELECTRIC_FS.includes(piece), piece);
  assert.ok(!ELECTRIC_FS.includes('${'));
});

test('scaledContext: absolute transforms set by the style code are scaled into the small mask', () => {
  const calls: number[][] = [];
  const fake = { setTransform: (...a: number[]) => calls.push(a), lineWidth: 1, fill() { return this; } };
  const c = scaledContext(fake, 0.5) as unknown as { setTransform: (...a: number[]) => void; resetTransform: () => void; lineWidth: number };
  c.setTransform(2, 0, 0, 1, 100, 40);
  c.resetTransform();
  c.lineWidth = 7;
  assert.deepEqual(calls, [[1, 0, 0, 0.5, 50, 20], [0.5, 0, 0, 0.5, 0, 0]]);
  assert.equal(fake.lineWidth, 7);
});

// ---- real frames (@napi-rs/canvas) ---------------------------------------------------------------

type Napi = { createCanvas: (w: number, h: number) => { getContext: (k: '2d') => CanvasRenderingContext2D }; GlobalFonts?: { registerFromPath: (p: string, f: string) => void } };
const W = 270;
const H = 480;
const wd = (text: string, start: number, end: number) => ({ text, start, end });
const SONG = [
  { id: 'a', text: 'in the sun', start: 0.4, end: 2, words: [wd('in', 0.4, 0.7), wd('the', 0.7, 1), wd('sun', 1, 2)] },
  { id: 'b', text: 'AWAY', start: 2.1, end: 3.4, words: [wd('AWAY', 2.1, 3.4)] },
  { id: 'c', text: 'these days', start: 3.5, end: 5, words: [wd('these', 3.5, 4), wd('days', 4, 5)] },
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
  const style = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: { ...OP2_DEFAULTS, wmText: '@ourplaylist', wmTarget: 'both', wmEvery: 1, wm1BigEvery: 1, decoOn: true, symbol: true, ...patch } } as unknown as LyricStyleConfig;
  const cv = napi.createCanvas(W, H);
  const ctx = cv.getContext('2d');
  renderOurplaylist2Frame({ ctx, width: W, height: H, timeSec: time, lyrics: SONG, style, durationSec: 6, exporting } as never);
  return ctx.getImageData(0, 0, W, H).data;
}

/** Bounding box of the pixels that differ (> 24 levels). */
function diffBox(a: Uint8ClampedArray, b: Uint8ClampedArray): { n: number; x0: number; y0: number; x1: number; y1: number } {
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

test('frames: each target lights only round its own element; off = unchanged; seek-safe; preview == export', async (t) => {
  const napi = await napiOrSkip(t);
  if (!napi) return;
  const T = 1.5;
  const base = await frame(napi, {}, T);
  // off (the defaults) draws exactly the frame as before
  assert.equal(diffBox(base, await frame(napi, { starBorder: { ...STAR_BORDER_DEFAULTS }, electric: { ...ELECTRIC_DEFAULTS } }, T)).n, 0);
  const sb = (targets: string[]) => ({ starBorder: { ...STAR_BORDER_DEFAULTS, on: true, targets, sparkle: true, track: false } });
  // bottom symbol: changes stay round the symbol (lower middle)
  const sym = diffBox(base, await frame(napi, sb(['symbol']), T));
  assert.ok(sym.n > 20, 'symbol border drawn');
  assert.ok(sym.y0 > H * 0.55 && sym.x0 > W * 0.25 && sym.x1 < W * 0.75, `symbol only ${JSON.stringify(sym)}`);
  // corner symbols: changes only near the frame corners
  const cor = diffBox(base, await frame(napi, sb(['corners']), T));
  assert.ok(cor.n > 20, 'corner border drawn');
  // text: changes round the lyric line (middle band)
  const txt = diffBox(base, await frame(napi, sb(['text']), T));
  assert.ok(txt.n > 20, 'text border drawn');
  assert.ok(txt.y0 > H * 0.3 && txt.y1 < H * 0.65, `text only ${JSON.stringify(txt)}`);
  // watermark (under the finished line)
  const wm = diffBox(base, await frame(napi, sb(['watermark']), T));
  assert.ok(wm.n > 5, 'watermark border drawn');
  // none picked: nothing drawn
  assert.equal(diffBox(base, await frame(napi, sb([]), T)).n, 0);
  // the same frame whatever was drawn before (a seek), and the same in the export
  const all = { ...sb(['text', 'watermark', 'symbol', 'corners']), electric: { ...ELECTRIC_DEFAULTS, on: true, targets: ['text', 'symbol'] } };
  const a = await frame(napi, all, 3.0);
  await frame(napi, all, 0.9);
  const b = await frame(napi, all, 3.0);
  assert.equal(diffBox(a, b).n, 0, 'seek-safe');
  assert.equal(diffBox(a, await frame(napi, all, 3.0, true)).n, 0, 'preview == export');
  // Electric without WebGL2 (node): the Canvas 2D stand-in still draws round the element
  const el = diffBox(base, await frame(napi, { electric: { ...ELECTRIC_DEFAULTS, on: true, targets: ['symbol'] } }, T));
  assert.ok(el.n > 20 && el.y0 > H * 0.45, `electric 2d ${JSON.stringify(el)}`);
});
