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
  edgeFxColor,
  edgeFxInvertHex,
  edgeFxIsLight,
  edgeFxTriggers,
  electricFit,
  electricHug,
  sanitizeElectric,
  sanitizeStarBorder,
} from './op2EdgeFx';
import { boxOutline, fieldContours, findPieces, polylineOutline, sampleField, shapeOutlines, smoothField, smoothLoop, traceEdgePiece } from './edgeShape';
import { starColors, starState } from './starBorderFx';
import { electricPieceState, spawnArc, ELECTRIC_ARCS } from './electricFx';
import { ELECTRIC_FS } from './electricGl';
import { OP2_DEFAULTS, ourplaylist2Settings } from './ourplaylist2Style';
import { op2EffectPreview } from './op2Preview';
import { electricColors, elementRegions, scaledContext } from './op2EdgeFxRender';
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
  // light look (dark ink painted over) = the effect colour is darker than the screen
  assert.equal(edgeFxIsLight('#00314D', '#A6D8FA'), true);
  assert.equal(edgeFxIsLight('#A6D8FA', '#00314D'), false);
  assert.equal(edgeFxIsLight('#ffffff', '#000000'), false);
});

test('colour modes: Match invert colours follows the screen and flips on invert; Custom stays; Custom inverted swaps', () => {
  const dark = { ink: '#A6D8FA', bg: '#00314D', inverted: false };
  const light = { ink: '#00314D', bg: '#A6D8FA', inverted: true };
  assert.equal(STAR_BORDER_DEFAULTS.colors, 'match');
  assert.equal(ELECTRIC_DEFAULTS.colors, 'match');
  assert.equal(edgeFxInvertHex('#ff0000'), '#00ffff');
  assert.equal(edgeFxInvertHex('#000000'), '#ffffff');
  // match: the screen's text colour, the light glow on the dark screen, the dark colour on the light one
  assert.equal(edgeFxColor('match', '#ff0000', dark), '#A6D8FA');
  assert.equal(edgeFxColor('match', '#ff0000', light), '#00314D');
  const sbM = { ...STAR_BORDER_DEFAULTS, trailOwn: true, trailColor: '#00ff00' };
  const a = starColors(sbM, dark);
  const b = starColors(sbM, light);
  assert.deepEqual([a.head, a.tail, a.track, a.light], [[0xa6, 0xd8, 0xfa], [0xa6, 0xd8, 0xfa], [0xa6, 0xd8, 0xfa], false]);
  assert.deepEqual([b.head, b.tail, b.track, b.light], [[0x00, 0x31, 0x4d], [0x00, 0x31, 0x4d], [0x00, 0x31, 0x4d], true]);
  const eM = electricColors(ELECTRIC_DEFAULTS, dark);
  const eL = electricColors(ELECTRIC_DEFAULTS, light);
  assert.deepEqual([eM.coreHex, eM.glowHex, eM.light], ['#A6D8FA', '#A6D8FA', false]);
  assert.deepEqual([eL.coreHex, eL.glowHex, eL.light], ['#00314D', '#00314D', true]);
  // custom: the own pickers as they are, on both screens
  const sbC = { ...STAR_BORDER_DEFAULTS, colors: 'custom' as const, color: '#ff0000', trailOwn: true, trailColor: '#00ff00' };
  for (const scr of [dark, light]) {
    const c = starColors(sbC, scr);
    assert.deepEqual([c.head, c.tail], [[255, 0, 0], [0, 255, 0]]);
    assert.deepEqual(electricColors({ ...ELECTRIC_DEFAULTS, colors: 'custom' }, scr), { coreHex: '#ecc7ff', glowHex: '#ad6dff', light: edgeFxIsLight('#ecc7ff', scr.bg) });
  }
  // custom inverted with the screen: the own colours, their inverse on the inverted screen
  const sbI = { ...sbC, colors: 'customInvert' as const };
  assert.deepEqual(starColors(sbI, dark).head, [255, 0, 0]);
  assert.deepEqual(starColors(sbI, light).head, [0, 255, 255]);
  assert.deepEqual(starColors(sbI, light).tail, [255, 0, 255]);
  const eI = electricColors({ ...ELECTRIC_DEFAULTS, colors: 'customInvert' }, light);
  assert.deepEqual([eI.coreHex, eI.glowHex], [edgeFxInvertHex('#ecc7ff'), edgeFxInvertHex('#ad6dff')]);
  // saved before the colour mode existed: an own colour stays own, the rest match the screen
  assert.equal(sanitizeStarBorder({ colorMode: 'custom', theme: 'dark' }).colors, 'custom');
  assert.equal(sanitizeStarBorder({ colorMode: 'theme' }).colors, 'match');
  assert.equal(sanitizeElectric({ colorMode: 'ink' }).colors, 'match');
  assert.equal(sanitizeElectric({ colorMode: 'custom' }).colors, 'custom');
  assert.equal(sanitizeElectric({ colors: 'customInvert' }).colors, 'customInvert');
  assert.equal(sanitizeElectric({ colors: 'rainbow' }).colors, 'match');
  assert.equal('theme' in sanitizeStarBorder({ theme: 'light' }), false);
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
  // the trigger looks below only run with Speed-ups & bursts on (off by default, see the bursts test)
  const s = { ...STAR_BORDER_DEFAULTS, bursts: true };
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
  const el = { ...ELECTRIC_DEFAULTS, arcs: 4, bursts: true };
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

/** Mean colour of the pixels an effect changed (vs the same frame with it off) and the screen colour there. */
function changed(base: Uint8ClampedArray, fx: Uint8ClampedArray): { n: number; rgb: [number, number, number]; luma: number; d: [number, number, number] } {
  let n = 0;
  const sum = [0, 0, 0];
  const dsum = [0, 0, 0];
  for (let i = 0; i < base.length; i += 4) {
    if (Math.abs(base[i] - fx[i]) + Math.abs(base[i + 1] - fx[i + 1]) + Math.abs(base[i + 2] - fx[i + 2]) > 60) {
      n++;
      for (let c = 0; c < 3; c++) {
        sum[c] += fx[i + c];
        dsum[c] += fx[i + c] - base[i + c];
      }
    }
  }
  const rgb = sum.map((v) => (n ? v / n : 0)) as [number, number, number];
  const d = dsum.map((v) => (n ? v / n : 0)) as [number, number, number];
  return { n, rgb, d, luma: (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255 };
}
const lumaAt = (d: Uint8ClampedArray, x: number, y: number) => {
  const i = (y * W + x) * 4;
  return (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
};

test('frames: Match invert colours flips with the screen on the invert frame; Custom stays; Custom inverted swaps (both effects)', async (t) => {
  const napi = await napiOrSkip(t);
  if (!napi) return;
  // find a dark screen and the inverted (light) screen after it: sample the background above the text
  const times = [0.5, 0.8, 1.2, 1.6, 2.2, 2.6, 3.0, 3.6, 4.2, 4.6];
  const bases = new Map<number, Uint8ClampedArray>();
  for (const tt of times) bases.set(tt, await frame(napi, {}, tt));
  const bgL = (tt: number) => lumaAt(bases.get(tt)!, Math.round(W / 2), 6);
  const darkT = times.find((tt) => bgL(tt) < 0.4);
  const lightT = times.find((tt) => bgL(tt) > 0.4);
  assert.ok(darkT !== undefined && lightT !== undefined, `need both screens ${times.map(bgL).join(',')}`);
  const darkFirst = darkT! < lightT!; // the start screen is the non-inverted one
  const startT = darkFirst ? darkT! : lightT!;
  const invT = darkFirst ? lightT! : darkT!;
  for (const which of ['starBorder', 'electric'] as const) {
    const on = (colors: string, own: Record<string, unknown> = {}) =>
      which === 'starBorder'
        ? { starBorder: { ...STAR_BORDER_DEFAULTS, on: true, targets: ['symbol', 'corners'], track: true, trackOpacity: 60, colors, ...own } }
        : { electric: { ...ELECTRIC_DEFAULTS, on: true, targets: ['symbol', 'corners'], intensity: 2, colors, ...own } };
    // match: lighter than the screen on the dark one, darker than the screen on the light one
    const mD = changed(bases.get(darkT!)!, await frame(napi, on('match'), darkT!));
    const mL = changed(bases.get(lightT!)!, await frame(napi, on('match'), lightT!));
    assert.ok(mD.n > 20 && mL.n > 20, `${which} match drawn ${mD.n} ${mL.n}`);
    assert.ok(mD.luma > bgL(darkT!) + 0.15, `${which} match light on dark ${mD.luma} vs ${bgL(darkT!)}`);
    assert.ok(mL.luma < bgL(lightT!) - 0.15, `${which} match dark on light ${mL.luma} vs ${bgL(lightT!)}`);
    // custom red: pushes the pixels towards red on both screens (more red than green / blue)
    const red = which === 'starBorder' ? { color: '#ff0000' } : { color: '#ff0000', glowColor: '#ff0000' };
    for (const tt of [darkT!, lightT!]) {
      const c = changed(bases.get(tt)!, await frame(napi, on('custom', red), tt));
      assert.ok(c.n > 20 && c.d[0] > c.d[1] + 30 && c.d[0] > c.d[2] + 30, `${which} custom red at ${tt} ${JSON.stringify(c)}`);
    }
    // custom inverted: red on the start screen, cyan (its inverse) on the inverted one
    const s0 = changed(bases.get(startT)!, await frame(napi, on('customInvert', red), startT));
    const s1 = changed(bases.get(invT)!, await frame(napi, on('customInvert', red), invT));
    assert.ok(s0.d[0] > s0.d[1] + 30 && s0.d[0] > s0.d[2] + 30, `${which} customInvert red ${JSON.stringify(s0)}`);
    assert.ok(s1.d[1] > s1.d[0] + 30 && s1.d[2] > s1.d[0] + 30, `${which} customInvert cyan ${JSON.stringify(s1)}`);
    // preview == export on the invert frame
    assert.equal(diffBox(await frame(napi, on('match'), invT), await frame(napi, on('match'), invT, true)).n, 0, `${which} preview == export`);
  }
});

// ---- Distance (2026-12-27: "too far from the text ... make it as close as possible and smooth") -----

/** A w x h anti-aliased disc mask of radius r at (cx, cy). */
function disc(w: number, h: number, cx: number, cy: number, r: number): Uint8Array {
  const a = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - r;
      a[y * w + x] = Math.round(255 * Math.min(1, Math.max(0, 0.5 - d)));
    }
  return a;
}

test('Distance: both effects default close (0.5 px at 360 = 1.5 px on a 1080 export), 0 allowed, old Gap dropped', () => {
  assert.equal(STAR_BORDER_DEFAULTS.distance, 0.5);
  assert.equal(ELECTRIC_DEFAULTS.distance, 0.5);
  assert.equal('gap' in STAR_BORDER_DEFAULTS, false);
  // a save from before (the old 6 px gap) comes back close; a chosen distance is kept and clamped
  assert.equal(sanitizeStarBorder({ gap: 6 }).distance, 0.5);
  assert.equal(sanitizeStarBorder({ distance: 0 }).distance, 0);
  assert.equal(sanitizeStarBorder({ distance: 12.5 }).distance, 12.5);
  assert.equal(sanitizeStarBorder({ distance: 99 }).distance, 40);
  assert.equal(sanitizeElectric({}).distance, 0.5);
  assert.equal(sanitizeElectric({ distance: -2 }).distance, 0);
  assert.equal(sanitizeElectric({ distance: 99 }).distance, 30);
});

test('Distance: Electric wander shrinks to hug the outline, grows back to the source wander as it rises', () => {
  const unit = 2.6; // a line of text ~ 260 CSS px
  const e = ELECTRIC_DEFAULTS;
  const at = (d: number) => electricHug(d, e.bend, e.crackle, unit, e.thickness);
  // the source wander is ~ bend x 9 x unit + crackle x 2 = 17 px; at 0 it is cut to ~ 0.4 px
  const z = at(0);
  assert.ok(z.hug > 0 && z.hug * (e.bend * 9 * unit + e.crackle * 2) <= 0.41, `hug at 0 ${z.hug}`);
  // at 0 the strand's inner side touches the edge: centre line out by ~ a third of its width
  assert.ok(z.level > 0 && z.level <= e.thickness * 0.35 + 1e-9, `level at 0 ${z.level}`);
  // monotonic: more distance = more wander and further out
  let prev = z;
  for (const d of [0.5, 1, 2, 4, 8, 16, 30]) {
    const c = at(d);
    assert.ok(c.hug >= prev.hug && c.level >= prev.level - 1e-9, `monotonic at ${d}`);
    prev = c;
  }
  // far enough: the source's full wander (hug 1), the band pushed out by half the distance
  const far = at(30);
  assert.equal(far.hug, 1);
  assert.equal(far.level, 15);
  // no bend / crackle: nothing to scale
  assert.equal(electricHug(0, 0, 0, unit, 1.5).hug, 1);
});

test('Distance: the shader scales the wander by uHug and offsets the strands by uLevel (source at 1 / 0)', () => {
  for (const s of ['float bendAmp = uBend * 8.0 * reachScale * uHug;', 'float dw = shape(warped, k) - uLevel;', 'float spread = shape(pr + sway, k) - uLevel;', 'float edge = abs(base - uLevel);'])
    assert.ok(ELECTRIC_FS.includes(s), s);
});

test('Distance: arcs stay short sparks near the edge when hugging', () => {
  const w = 200;
  const h = 200;
  const a = disc(w, h, 100, 100, 60);
  const P = findPieces(a, w, h, 4, 3, 12);
  const shape = traceEdgePiece(a, w, h, P, P.pieces[0], 1, true)!;
  const lens = (hug: number) => {
    const out: number[] = [];
    for (let i = 0; i < 60; i++) {
      const arc = spawnArc(shape, 0, rng01(i + 1), null, hug);
      if (arc) out.push(Math.hypot(arc.bx - arc.ax, arc.by - arc.ay), Math.abs(arc.bow));
    }
    return out;
  };
  const src = lens(1);
  const tight = lens(0.05);
  assert.ok(src.length > 20 && tight.length > 20);
  const maxTight = Math.max(...tight);
  assert.ok(maxTight <= shape.size * 0.3 * 0.25 + 1e-6, `tight arcs ${maxTight} vs size ${shape.size}`);
  assert.ok(Math.max(...src) > maxTight * 2, 'source arcs are longer');
});
function rng01(seed: number) {
  let x = seed * 9301 + 49297;
  return () => ((x = (x * 9301 + 49297) % 233280) / 233280);
}

test('Distance: a Star border outline sits at the distance from the shape, smooth (no pixel steps)', () => {
  const w = 160;
  const h = 160;
  const a = disc(w, h, 80, 80, 40);
  const P = findPieces(a, w, h, 4, 3, 12);
  for (const level of [0, 0.5, 3, 10]) {
    const shape = traceEdgePiece(a, w, h, P, P.pieces[0], level + 1, false)!;
    const [o] = shapeOutlines(shape, level, 1, shape.ox, shape.oy);
    assert.ok(o, `outline at ${level}`);
    const p = { x: 0, y: 0, nx: 0, ny: 0 };
    let worst = 0;
    let turn = 0;
    let prev: number | null = null;
    const n = 400;
    for (let i = 0; i < n; i++) {
      o.pointAt((i / n) * o.total, p);
      worst = Math.max(worst, Math.abs(Math.hypot(p.x - 80, p.y - 80) - (40 + level)));
      const ang = Math.atan2(p.ny, p.nx);
      if (prev !== null) turn = Math.max(turn, Math.abs(Math.atan2(Math.sin(ang - prev), Math.cos(ang - prev))));
      prev = ang;
    }
    assert.ok(worst < 0.6, `radius error at ${level}: ${worst}`);
    // a circle of ~ 250 px: neighbours (every ~0.6 px) turn by well under 10 degrees, no staircase
    assert.ok(turn < (10 * Math.PI) / 180, `max turn at ${level}: ${((turn * 180) / Math.PI).toFixed(1)} deg`);
  }
  // the field blur keeps a straight edge where it was, and smoothLoop does not shrink a square loop much
  const f = new Float32Array(9 * 9).map((_, i) => (i % 9) - 4);
  smoothField(f, 9, 9);
  assert.ok(Math.abs(f[4 * 9 + 4]) < 1e-6);
  const sq: number[] = [];
  for (let i = 0; i < 40; i++) sq.push(Math.cos((i / 40) * Math.PI * 2) * 20, Math.sin((i / 40) * Math.PI * 2) * 20);
  const sm = smoothLoop(sq);
  assert.ok(Math.abs(Math.hypot(sm[0], sm[1]) - 20) < 0.2);
});

test('Distance: the element is found on a coarse grid and traced again sharper over its own regions', () => {
  // two blobs far apart = two regions; close ones merge; many are one
  const w = 100;
  const h = 100;
  const a = new Uint8Array(w * h);
  const blob = (x0: number, y0: number) => {
    for (let y = y0; y < y0 + 6; y++) for (let x = x0; x < x0 + 6; x++) a[y * w + x] = 255;
  };
  blob(2, 2);
  blob(90, 90);
  const r = elementRegions(a, w, h, 0.25, 400, 400, 4);
  assert.equal(r.length, 2);
  for (const b of r) assert.ok(b.x1 - b.x0 < 60 && b.y1 - b.y0 < 60, JSON.stringify(b));
  // the regions cover the blobs (frame px = mask px / 0.25)
  assert.ok(r.some((b) => b.x0 <= 8 && b.x1 >= 32) && r.some((b) => b.x0 <= 360 && b.x1 >= 384));
  for (let i = 0; i < 10; i++) blob(10 + i * 8, 50);
  assert.ok(elementRegions(a, w, h, 0.25, 400, 400, 4).length <= 4);
  // the scaled context also shifts: an absolute setTransform lands in the region's own grid
  const calls: number[][] = [];
  const fake = { setTransform: (...v: number[]) => calls.push(v) };
  scaledContext(fake, 2, -10, -20).setTransform(1, 0, 0, 1, 5, 5);
  assert.deepEqual(calls[0], [2, 0, 0, 2, 0, -10]);
});

test('frames: Distance 0 keeps Electric and Star border light next to the shape; a big distance spreads it out', async (t) => {
  const napi = await napiOrSkip(t);
  if (!napi) return;
  const T = 1.5;
  const base = await frame(napi, {}, T);
  const spread = (fx: Uint8ClampedArray) => {
    const b = diffBox(base, fx);
    return { n: b.n, area: (b.x1 - b.x0 + 1) * (b.y1 - b.y0 + 1) };
  };
  const el = (distance: number) => ({ electric: { ...ELECTRIC_DEFAULTS, on: true, targets: ['symbol'], arcs: 0, react: 'off', distance } });
  const e0 = spread(await frame(napi, el(0), T));
  const e30 = spread(await frame(napi, el(30), T));
  assert.ok(e0.n > 10, 'electric drawn at 0');
  assert.ok(e0.area < e30.area, `electric close ${JSON.stringify(e0)} < far ${JSON.stringify(e30)}`);
  const sb = (distance: number) => ({ starBorder: { ...STAR_BORDER_DEFAULTS, on: true, targets: ['symbol'], still: true, track: true, trackOpacity: 100, distance } });
  const s0 = spread(await frame(napi, sb(0), T));
  const s20 = spread(await frame(napi, sb(20), T));
  assert.ok(s0.n > 10 && s0.area < s20.area, `star border close ${JSON.stringify(s0)} < far ${JSON.stringify(s20)}`);
});
