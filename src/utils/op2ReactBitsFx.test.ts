/**
 * ourplaylist v2 edge effects, 2026-12-27 (the user: "fix the star border and make sure I can turn off
 * the random speed up things and add these effects ... lyrics, watermark, both corner and the bottom
 * symbol"):
 *  - Star border fix: a steady, constant speed along every outline (no lap-share racing on big
 *    letters, no jumps when a W / Y / turning symbol is re-traced), every letter gets its border;
 *  - "Speed-ups & bursts": one switch per effect, off by default (old saves migrate off unless they
 *    had picked a trigger look), off = nothing reacts to the triggers;
 *  - the React Bits Electric border, Fluid glass, Lightning and Metallic paint: settings, sanitisers,
 *    pure time state, shaders, and real frames with @napi-rs/canvas (set CANVAS_MOD; Canvas 2D paths)
 *    on each of the four elements.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  ELECTRIC_BORDER_DEFAULTS,
  ELECTRIC_DEFAULTS,
  FIRE_DEFAULTS,
  FLUID_GLASS_DEFAULTS,
  LIGHTNING_DEFAULTS,
  METALLIC_DEFAULTS,
  STAR_BORDER_DEFAULTS,
  edgeFxLineStart,
  edgeFxTriggerCount,
  sanitizeElectric,
  sanitizeElectricBorder,
  sanitizeFluidGlass,
  sanitizeLightning,
  sanitizeMetallic,
  sanitizeStarBorder,
} from './op2EdgeFx';
import { fieldContours, findPieces, polylineOutline, shapeOutlines, traceEdgePiece, MAX_PIECE_OUTLINES } from './edgeShape';
import { starHead, starState } from './starBorderFx';
import { electricPieceState } from './electricFx';
import { ebState, ring, EB_SURGE_SPEED } from './electricBorderFx';
import { lightningFlicker, lightningPhase, strikeEnvelope, LT_LEADER, LT_LIFE } from './lightningFx';
import { metallicDepth, METALLIC_FS } from './metallicFx';
import { fluidGlassFragment, glassBody, glassMorph } from './fluidGlassFx';
import { poseProbe } from './op2EdgeFxRender';
import { OP2_DEFAULTS, ourplaylist2Settings } from './ourplaylist2Style';
import { op2EffectPreview } from './op2Preview';
import type { LyricLine, LyricStyleConfig } from '../types/studio';

const grid = (w: number, h: number, rects: Array<[number, number, number, number]>) => {
  const a = new Uint8Array(w * h);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) a[y * w + x] = 255;
  return a;
};

// ---- settings --------------------------------------------------------------------------------------

test('Speed-ups & bursts: off by default on Star border, Electric and the four new effects; all effects off', () => {
  for (const d of [STAR_BORDER_DEFAULTS, ELECTRIC_DEFAULTS, ELECTRIC_BORDER_DEFAULTS, FLUID_GLASS_DEFAULTS, LIGHTNING_DEFAULTS, METALLIC_DEFAULTS]) {
    assert.equal(d.bursts, false);
    assert.equal(d.on, false);
    assert.deepEqual(d.targets, ['text']);
  }
  assert.equal(FIRE_DEFAULTS.on, false);
  const s = ourplaylist2Settings({ animationStyle: 'ourplaylist-v2' } as unknown as LyricStyleConfig);
  for (const k of ['starBorder', 'electric', 'electricBorder', 'fluidGlass', 'lightning', 'metallic'] as const) {
    assert.equal(s[k].on, false, k);
    assert.equal(s[k].bursts, false, k);
  }
  assert.deepEqual(OP2_DEFAULTS.metallic.targets, ['text']);
});

test('old saves: the switch reads off unless a trigger look other than the old default was picked', () => {
  // saved before the switch: the old defaults (fast lap on each new line, hot spot on each new line) -> off
  assert.equal(sanitizeStarBorder({ on: true, anim: 'lap', trigger: 'line', pulse: true }).bursts, false);
  assert.equal(sanitizeElectric({ on: true, react: 'change', reactOn: 'line' }).bursts, false);
  // an explicit choice keeps its look
  assert.equal(sanitizeStarBorder({ anim: 'brighten' }).bursts, true);
  assert.equal(sanitizeStarBorder({ anim: 'lap', trigger: 'step' }).bursts, true);
  assert.equal(sanitizeStarBorder({ anim: 'none', trigger: 'interval' }).bursts, false);
  assert.equal(sanitizeElectric({ react: 'roam' }).bursts, true);
  assert.equal(sanitizeElectric({ react: 'change', reactOn: 'interval' }).bursts, true);
  assert.equal(sanitizeElectric({ react: 'off', reactOn: 'interval' }).bursts, false);
  // once saved, the switch wins
  assert.equal(sanitizeStarBorder({ anim: 'brighten', bursts: false }).bursts, false);
  assert.equal(sanitizeElectric({ bursts: true }).bursts, true);
  // the detailed trigger settings are kept either way
  assert.equal(sanitizeStarBorder({ anim: 'reveal', bursts: false }).anim, 'reveal');
});

test('the four React Bits effects: source prop defaults, sanitised (targets any mix in a fixed order, ranges clamped, junk dropped)', () => {
  const eb = ELECTRIC_BORDER_DEFAULTS;
  assert.deepEqual([eb.color, eb.speed, eb.chaos, eb.spread, eb.thickness, eb.strands, eb.glow, eb.intensity, eb.arcs, eb.flicker, eb.radius, eb.cursorRadius, eb.intro], ['#7df9ff', 1, 0.5, 0.6, 1.5, 3, 0.6, 0.8, 1, 0.5, 24, 90, true]);
  const fg = FLUID_GLASS_DEFAULTS;
  assert.deepEqual([fg.refraction, fg.dispersion, fg.reflection, fg.frost, fg.color, fg.tint, fg.shadow, fg.elevation, fg.wobble, fg.spin, fg.idle], [1, 0.35, 1, 0, '#ffffff', 0, 0.5, 0.4, 0.5, 0.3, true]);
  assert.equal(fg.shape, 'element');
  const lt = LIGHTNING_DEFAULTS;
  assert.deepEqual([lt.color, lt.bolts, lt.spread, lt.branches, lt.angle, lt.size, lt.thickness, lt.glow, lt.intensity, lt.speed, lt.flicker, lt.opacity, lt.paused], ['#4d6bff', 1, 0.6, 0.5, 0, 1, 1, 1, 1, 1, 0.6, 1, false]);
  const mt = METALLIC_DEFAULTS;
  assert.deepEqual([mt.color, mt.density, mt.softness, mt.dispersion, mt.distortion, mt.edgeBend, mt.angle, mt.speed, mt.scale, mt.rotation, mt.tilt, mt.intro, mt.paused], ['#ffffff', 2, 0.1, 0.3, 0.07, 0.6, 70, 1, 0.6, 0, 0.5, true, false]);
  const e = sanitizeElectricBorder({ on: true, targets: ['corners', 'x', 'text'], speed: 99, strands: 2.6, color: 'red', quality: 'ultra', outline: 'blob' });
  assert.deepEqual(e.targets, ['text', 'corners']);
  assert.deepEqual([e.speed, e.strands, e.color, e.quality, e.outline], [4, 3, '#7df9ff', 'medium', 'shape']);
  const g = sanitizeFluidGlass({ shape: 'torus', refraction: -3, targets: ['symbol', 'watermark'] });
  assert.deepEqual([g.shape, g.refraction, g.targets], ['torus', 0, ['watermark', 'symbol']]);
  assert.equal(sanitizeFluidGlass({ shape: 'sphere' }).shape, 'element');
  const l = sanitizeLightning({ bolts: 9, aim: 'down', branches: 2 });
  assert.deepEqual([l.bolts, l.aim, l.branches], [4, 'out', 1]);
  const m = sanitizeMetallic({ density: 0, light: 'yes', dispersion: -5, targets: [] });
  assert.deepEqual([m.density, m.light, m.dispersion, m.targets], [0.5, 'auto', -1, []]);
  // saved per style; the effect preview switches each on (text when nothing is picked)
  const s = ourplaylist2Settings({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 21, lightning: { on: true, targets: ['corners'] }, metallic: { targets: [] } } } as unknown as LyricStyleConfig);
  assert.equal(s.lightning.on, true);
  assert.deepEqual(s.lightning.targets, ['corners']);
  for (const id of ['electricBorder', 'fluidGlass', 'lightning', 'metallic'] as const) {
    const p = op2EffectPreview(id, s).patch as Record<string, { on: boolean; targets: string[] }>;
    assert.equal(p[id].on, true, id);
    assert.ok(p[id].targets.length > 0, id);
  }
});

// ---- Star border fix ---------------------------------------------------------------------------------

test('Star border, Speed-ups & bursts off: the triggers change nothing (no fast lap, pulse, brighten or reveal)', () => {
  for (const anim of ['lap', 'brighten', 'reveal', 'none'] as const) {
    const s = { ...STAR_BORDER_DEFAULTS, anim, pulse: true };
    for (const t of [1.05, 1.3, 1.7, 2.4]) {
      const a = starState(s, [1], t);
      const b = starState(s, [], t);
      assert.deepEqual(a, b, `${anim} at ${t}`);
      assert.equal(a.pulses.length, 0);
      assert.equal(a.lap, 0);
      assert.equal(a.reveal, 1);
      assert.equal(a.boost, 0);
      assert.equal(a.motion, 1 / s.duration, 'one steady cruise speed');
    }
  }
  // on: the old trigger looks come back
  assert.ok(starState({ ...STAR_BORDER_DEFAULTS, bursts: true }, [1], 1.45).lap !== 0);
});

test('Star border: constant px speed along every outline, steady when an outline is re-traced a little longer', () => {
  const s = { ...STAR_BORDER_DEFAULTS };
  const pace = { v: 30, t0: 2 };
  const st = (t: number) => starState(s, [], t);
  // the same speed on a small and a big outline (was: one lap per Lap time each, so big letters raced)
  for (const total of [60, 300, 1200]) {
    const a = starHead(st(3), total, 3, pace, 1);
    const b = starHead(st(3.5), total, 3.5, pace, 1);
    assert.ok(Math.abs(b.at - a.at - 15) < 1e-9, `moves 15 px in 0.5 s on ${total}`);
    assert.equal(a.speed, 30);
  }
  // a re-trace 1 px longer moves the star by under 1 px (counted from the line start, not from 0)
  const t = 4.9; // under a lap into the line
  const p1 = starHead(st(t), 100, t, pace, 1).at % 100;
  const p2 = starHead(st(t), 101, t, pace, 1).at % 101;
  assert.ok(Math.abs(p1 - p2) < 1e-9);
  // (counted from 0 s, 30 px / s for 9.7 s, the same 1 px would move it by 2 px)
  assert.ok(Math.abs(((30 * 9.7) % 100) - ((30 * 9.7) % 101)) > 1.5);
  // without a pace: laps (symbols / watermark), as before
  assert.equal(starHead(st(2), 100, 2, null, 1).at, 50);
  assert.equal(edgeFxLineStart({ lines: [{ start: 0.4 }, { start: 2.1 }] }, 3), 2.1);
  assert.equal(edgeFxLineStart({ lines: [{ start: 0.4 }] }, 0.1), 0);
});

test('Star border: every letter of a long line gets its border (was capped at 8 outlines per piece), dots too', () => {
  // 14 letters close enough to be one piece, and an i-dot sized speck
  const rects: Array<[number, number, number, number]> = [];
  for (let i = 0; i < 14; i++) rects.push([10 + i * 22, 30, 26 + i * 22, 70]);
  rects.push([12, 18, 18, 24]);
  const W = 340;
  const H = 100;
  const a = grid(W, H, rects);
  const P = findPieces(a, W, H, 4, 3);
  assert.equal(P.pieces.length, 1, 'one piece');
  const shape = traceEdgePiece(a, W, H, P, P.pieces[0], 2, false)!;
  const outlines = shapeOutlines(shape, 0.5, 1, 0, 0, 'corner');
  assert.ok(MAX_PIECE_OUTLINES >= 32);
  assert.equal(outlines.length, 15, `${outlines.length} outlines`);
});

test('Star border: a letter outline starts at its top-left, so a moved line keeps the star on the same spot; a turning symbol starts at its own up', () => {
  const W = 200;
  const H = 120;
  // a W-like shape: two equal tops (the old "straight up from the centre" start flipped between them)
  const wshape = (dx: number) => grid(W, H, [[20 + dx, 20, 34 + dx, 90], [60 + dx, 30, 74 + dx, 90], [100 + dx, 20, 114 + dx, 90], [20 + dx, 76, 114 + dx, 90]]);
  const start = (dx: number) => {
    const a = wshape(dx);
    const P = findPieces(a, W, H, 4, 3);
    const s = traceEdgePiece(a, W, H, P, P.pieces[0], 2, false)!;
    const loop = fieldContours(s, 0.5, 6, 'corner')[0];
    return [loop[0] + s.ox - dx, loop[1] + s.oy];
  };
  const s0 = start(0);
  for (const dx of [1, 3, 7, 12]) {
    const s1 = start(dx);
    assert.ok(Math.hypot(s1[0] - s0[0], s1[1] - s0[1]) < 1.5, `start stays put when moved ${dx} px: ${s0} vs ${s1}`);
  }
  // pose rule: the start is the point in the symbol's up direction from its centre
  const a = grid(W, H, [[60, 20, 140, 100]]);
  const P = findPieces(a, W, H);
  const sq = traceEdgePiece(a, W, H, P, P.pieces[0], 4, false)!;
  const cx = 100 - sq.ox;
  const cy = 60 - sq.oy;
  const right = shapeOutlines(sq, 0.5, 1, 0, 0, { x: cx, y: cy, angle: 0 })[0].pointAt(0, { x: 0, y: 0, nx: 0, ny: 0 });
  assert.ok(right.x - cx > 35 && Math.abs(right.y - cy) < 3, `starts to the right ${right.x - cx}, ${right.y - cy}`);
});

test('pose probe: reads where a symbol is drawn and which way its up points (opApplyPose transforms)', () => {
  const calls: number[][] = [];
  let m = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const fake = {
    getTransform: () => m,
    setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) => {
      m = { a, b, c, d, e, f };
    },
    fill: () => calls.push([1]),
  };
  const out: Array<{ x: number; y: number; up: number }> = [];
  const view = poseProbe(fake as unknown as CanvasRenderingContext2D, 2, 0, 0, out);
  // screen angle 90 degrees (turned clockwise a quarter), at (50, 30) frame px on a 2x mask
  const phi = Math.PI / 2;
  view.setTransform(2 * Math.cos(phi), 2 * Math.sin(phi), -2 * Math.sin(phi), 2 * Math.cos(phi), 100, 60);
  view.fill();
  view.fill();
  assert.equal(out.length, 1);
  assert.ok(Math.abs(out[0].x - 50) < 1e-9 && Math.abs(out[0].y - 30) < 1e-9);
  // up (0, -1) turned a quarter clockwise points right: angle 0
  assert.ok(Math.abs(out[0].up) < 1e-9, `${out[0].up}`);
  assert.equal(calls.length, 2, 'the drawing still happens');
});

test('Electric, Speed-ups & bursts off: no hot spot, ripple, surge or arc burst on triggers (React is ignored)', () => {
  const a = grid(160, 100, [[20, 20, 140, 40], [20, 60, 140, 80], [20, 20, 40, 80]]);
  const P = findPieces(a, 160, 100);
  const shape = traceEdgePiece(a, 160, 100, P, P.pieces[0], 0)!;
  for (const react of ['change', 'roam'] as const) {
    const el = { ...ELECTRIC_DEFAULTS, react, arcs: 4 };
    for (const t of [1.55, 1.8, 2.6]) {
      const x = electricPieceState(el, shape, t, [1.5], 3, 1, 1);
      assert.equal(x.hover.power, 0, `${react} ${t}`);
      assert.equal(x.pulses.length, 0);
      assert.equal(x.boost, 0);
      assert.equal(x.flash, 0);
      assert.deepEqual(x, electricPieceState(el, shape, t, [], 3, 1, 1), 'the same with or without triggers');
    }
    assert.ok(electricPieceState({ ...el, bursts: true }, shape, 1.6, [1.5], 3, 1, 1).hover.power > 0.1);
  }
});

// ---- Electric border ---------------------------------------------------------------------------------

test('Electric border: the source noise is periodic round the border; state is a pure function of time; surges only with bursts', () => {
  for (const [x, y] of [[0.3, 1.2], [5.7, -2.1], [11.2, 40.5]]) {
    const a = ring(x, y, 7, 3);
    const b = ring(x + 7, y, 7, 3);
    assert.ok(Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9, 'periodic in x');
    assert.ok(Math.abs(a[0]) <= 1.5);
  }
  const s = { ...ELECTRIC_BORDER_DEFAULTS, arcs: 3 };
  for (const t of [0.4, 2.2, 7.9]) assert.deepEqual(ebState(s, 400, t, [2], 5), ebState(s, 400, t, [2], 5));
  let arcs = 0;
  for (let i = 0; i < 60; i++) arcs += ebState(s, 400, 1 + i * 0.29, [], 5).arcs.length;
  assert.ok(arcs > 5, `ambient arcs ${arcs}`);
  for (const t of [2.05, 2.4, 3.5]) {
    const off = ebState(s, 400, t, [2], 5);
    assert.equal(off.pulses.length, 0);
    assert.equal(off.hover.power, 0);
    assert.deepEqual(off, ebState(s, 400, t, [], 5), 'triggers change nothing when off');
  }
  const on = ebState({ ...s, bursts: true }, 400, 2.3, [2], 5);
  assert.equal(on.pulses.length, 1);
  assert.ok(on.hover.power > 0.2);
  assert.equal(EB_SURGE_SPEED, 560);
});

// ---- Lightning -----------------------------------------------------------------------------------------

test('Lightning: the source strike envelope (leader, flash, fade), flicker and phase are functions of time', () => {
  assert.equal(strikeEnvelope(-0.1).env, 0);
  assert.equal(strikeEnvelope(LT_LIFE + 0.01).env, 0);
  const leader = strikeEnvelope(LT_LEADER / 2);
  assert.ok(leader.progress > 0.4 && leader.progress < 0.6 && !leader.landed);
  const hit = strikeEnvelope(LT_LEADER + 0.01);
  assert.ok(hit.landed && hit.env > 1.4 && hit.flash > 0.4);
  assert.ok(strikeEnvelope(LT_LIFE - 0.05).env < 0.05);
  assert.equal(lightningFlicker(0.3, 1.7, 0), 1);
  assert.equal(lightningFlicker(0.3, 1.7, 0.6), lightningFlicker(0.3, 1.7, 0.6));
  assert.ok(Math.abs(lightningPhase({ speed: 1, paused: false }, 0) - 0.21) < 1e-9);
  assert.ok(Math.abs(lightningPhase({ speed: 1, paused: false }, 10) - 0.21) < 1e-9, 'wraps every 10 / speed s');
  assert.equal(lightningPhase({ speed: 3, paused: true }, 4.2), lightningPhase({ speed: 3, paused: true }, 0));
});

// ---- Metallic paint / Fluid glass ----------------------------------------------------------------------

test('Metallic paint: the source depth image from the element shape (Poisson dome: deep inside, 255 at the edge; coverage in green)', () => {
  const a = grid(80, 60, [[10, 10, 70, 50]]);
  const P = findPieces(a, 80, 60);
  const shape = traceEdgePiece(a, 80, 60, P, P.pieces[0], 4, false)!;
  const d = metallicDepth(shape, 0.5);
  assert.equal(d, metallicDepth(shape, 0.5), 'cached per shape');
  const at = (x: number, y: number) => (Math.round(y) * shape.width + Math.round(x)) * 4;
  const cx = shape.pad + 30;
  const cy = shape.pad + 20;
  assert.ok(d[at(cx, cy)] < 40, `deep in the middle ${d[at(cx, cy)]}`);
  assert.ok(d[at(shape.pad + 1, cy)] > d[at(cx, cy)] + 60, 'shallower at the edge');
  assert.equal(d[at(cx, cy) + 1], 255, 'covered inside');
  assert.equal(d[at(1, 1) + 1], 0, 'not outside');
  assert.ok(METALLIC_FS.startsWith('#version 300 es'));
  for (const piece of ['float getColorChanges(', 'float snoise(vec2 v)', 'float blurEdge3x3(', 'u_colorTint', 'float pour = u_reveal * 1.25 - 0.1;']) assert.ok(METALLIC_FS.includes(piece), piece);
});

test('Fluid glass: the source shaders per shape pair; morph only with bursts; the body state is finite (an element shown from the start too)', () => {
  const fs = fluidGlassFragment('lens', 'torus', true);
  assert.ok(fs.startsWith('#version 300 es'));
  for (const piece of ['float shapeA(vec3 p)', 'float shapeB(vec3 p)', 'd = mix(d, shapeB(p), uMorph);', 'void traceInterior(', 'vec4 shadeTrace(', 'float shadowAt(', 'uniform sampler2D uFrame;']) assert.ok(fs.includes(piece), piece);
  assert.ok(!fs.includes('${'));
  assert.ok(fluidGlassFragment('element', 'element', false).includes('return elementField(gW) / uScale;'));
  const s = { ...FLUID_GLASS_DEFAULTS };
  assert.deepEqual(glassMorph(s, 3, 2, 2.1), { from: 'element', to: 'element', k: 1, since: Infinity });
  const m = glassMorph({ ...s, bursts: true }, 1, 2, 2.4);
  assert.equal(m.from, 'element');
  assert.equal(m.to, 'lens');
  assert.ok(m.k > 0.4 && m.k < 0.6);
  assert.equal(edgeFxTriggerCount({ lines: [{ start: 1 }, { start: 3 }] }, 'line', 4, 3.5), 2);
  assert.equal(edgeFxTriggerCount(null, 'interval', 2, 5), 3);
  const a = grid(80, 60, [[10, 10, 70, 50]]);
  const P = findPieces(a, 80, 60);
  const shape = traceEdgePiece(a, 80, 60, P, P.pieces[0], 4, false)!;
  for (const shapeName of ['element', 'lens', 'blob', 'cube', 'pill', 'torus', 'prism', 'diamond'] as const) {
    const b = glassBody({ ...s, shape: shapeName }, shape, [0, 0, 1], 5, -Infinity, glassMorph({ ...s, shape: shapeName }, 0, -Infinity, 5), { w: 360, h: 640 });
    for (const v of [b.cx, b.cy, b.bound, b.scale, b.presence, ...b.inverse, ...Object.values(b.region)]) assert.ok(Number.isFinite(v), `${shapeName} ${JSON.stringify(b.region)}`);
    assert.equal(b.presence, 1);
  }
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

const NEW_FX = [
  ['electricBorder', ELECTRIC_BORDER_DEFAULTS],
  ['fluidGlass', FLUID_GLASS_DEFAULTS],
  ['lightning', LIGHTNING_DEFAULTS],
  ['metallic', METALLIC_DEFAULTS],
] as const;

test('frames: each new effect draws on each of the 4 elements, only round it; off = unchanged; seek-safe; preview == export', async (t) => {
  const napi = await napiOrSkip(t);
  if (!napi) return;
  const T = 1.5;
  const base = await frame(napi, {}, T);
  const where: Record<string, (b: ReturnType<typeof diffBox>) => boolean> = {
    text: (b) => b.y0 > H * 0.25 && b.y1 < H * 0.7,
    symbol: (b) => b.y0 > H * 0.5 && b.y1 < H * 0.85,
    corners: (b) => b.y0 < H * 0.3 || b.y1 > H * 0.7,
  };
  for (const [id, D] of NEW_FX) {
    assert.equal(diffBox(base, await frame(napi, { [id]: { ...D } }, T)).n, 0, `${id} off = unchanged`);
    for (const target of ['text', 'symbol', 'corners'] as const) {
      const b = diffBox(base, await frame(napi, { [id]: { ...D, on: true, targets: [target], intro: false } }, T));
      assert.ok(b.n > 15, `${id} on ${target}: ${b.n}`);
      assert.ok(where[target](b), `${id} only round ${target}: ${JSON.stringify(b)}`);
    }
    // a High preview draws exactly like the export (the 2D paths' sample spacing)
    const all = { [id]: { ...D, on: true, targets: ['text', 'watermark', 'symbol', 'corners'], quality: 'high' } };
    const a = await frame(napi, all, 3.0);
    await frame(napi, all, 0.9);
    assert.equal(diffBox(a, await frame(napi, all, 3.0)).n, 0, `${id} seek-safe`);
    assert.equal(diffBox(a, await frame(napi, all, 3.0, true)).n, 0, `${id} preview == export`);
  }
});

test('frames: the watermark gets each new effect too', async (t) => {
  const napi = await napiOrSkip(t);
  if (!napi) return;
  // find a moment the watermark is on screen: the frame with it differs from the one without it
  const wm = { wmEvery: 1, wmTarget: 'both', wm1BigEvery: 1 };
  let T = -1;
  for (const x of [1.2, 1.5, 1.8, 1.95, 2.3, 2.7, 3.1]) {
    if (diffBox(await frame(napi, { ...wm, wmShow: false }, x), await frame(napi, wm, x)).n > 10) {
      T = x;
      break;
    }
  }
  if (T < 0) {
    t.diagnostic('no watermark on screen in this short song: skipped');
    return;
  }
  const base = await frame(napi, wm, T);
  for (const [id, D] of NEW_FX) {
    const b = diffBox(base, await frame(napi, { ...wm, [id]: { ...D, on: true, targets: ['watermark'], intro: false } }, T));
    assert.ok(b.n > 5, `${id} on the watermark: ${b.n}`);
  }
});

test('frames: Speed-ups & bursts off = the trigger settings change nothing; on = a reaction right after a trigger', async (t) => {
  const napi = await napiOrSkip(t);
  if (!napi) return;
  const T = 2.25; // just after the line at 2.1
  const cases: Array<[string, Record<string, unknown>]> = [
    ['starBorder', { ...STAR_BORDER_DEFAULTS, on: true, targets: ['text'], anim: 'lap', pulse: true }],
    ['electric', { ...ELECTRIC_DEFAULTS, on: true, targets: ['text'], react: 'change' }],
    ['electricBorder', { ...ELECTRIC_BORDER_DEFAULTS, on: true, targets: ['text'], intro: false }],
    ['lightning', { ...LIGHTNING_DEFAULTS, on: true, targets: ['text'] }],
    ['fluidGlass', { ...FLUID_GLASS_DEFAULTS, on: true, targets: ['text'], intro: false }],
  ];
  for (const [id, s] of cases) {
    const line = await frame(napi, { [id]: { ...s, trigger: 'line', reactOn: 'line' } }, T);
    const timer = await frame(napi, { [id]: { ...s, trigger: 'interval', reactOn: 'interval', every: 7 } }, T);
    assert.equal(diffBox(line, timer).n, 0, `${id}: off, the trigger does nothing`);
    const on = await frame(napi, { [id]: { ...s, bursts: true, trigger: 'line', reactOn: 'line' } }, T);
    const onTimer = await frame(napi, { [id]: { ...s, bursts: true, trigger: 'interval', reactOn: 'interval', every: 7 } }, T);
    assert.ok(diffBox(on, onTimer).n > 0, `${id}: on, a new line reacts`);
  }
});
