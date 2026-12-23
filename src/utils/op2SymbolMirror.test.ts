/**
 * ourplaylist v2 'Mirror symbols on each step' (2026-12-23, the user's report: on the word-finisher
 * syllables "y yo le pre-" -> "pregun-" -> "pregunto" the colours swap but the symbols never flip).
 *
 * Root cause: only the small bottom star was mirrored, as a scale(-1, 1) before its spin, and every
 * symbol is left-right symmetric with a point on top, so the mirror only showed as the spin angle
 * jumping from +a to -a (often a degree or two) and spinning backwards; the two big corner symbols
 * were never mirrored. Now every symbol mirrors once per step (x-scale sign toggles about its own
 * centre) and a symmetric one turns half a point step, so points land where the gaps were.
 *
 * Checked on whole frames drawn by the renderer the preview and the export both call, at 24, 30 and
 * 60 fps, in the user's setup: 16:9, light blue / near-black, 5-point stars in the top-left and
 * bottom-right corners, a 7-point star at the bottom, watermark '@sp3d_up'.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { OP2_VERSION, buildOp2Plan, op2Colors, op2LineAt, op2StarPoints, op2ToneAt, op2Visible, ourplaylist2Settings, type Op2Finisher } from './ourplaylist2Style';
import { renderOurplaylist2Frame } from './ourplaylist2Renderer';
import { presetDefaults } from './styleSettings';
import { opFlipPose, opSymbolPeriod } from './opSymbolFlip';

const W = 640;
const H = 360;
const mk = (id: string, words: Array<[string, number, number]>): LyricLine =>
  ({ id, text: words.map((w) => w[0]).join(' '), start: words[0][1], end: words[words.length - 1][2], words: words.map(([text, start, end]) => ({ text, start, end })) }) as LyricLine;
// "pregunto" sung slowly so the word finisher shows pre- -> pregun- -> pregunto; a gap (4.6 -> 7) for Smart's beat inverts
const SONG: LyricLine[] = [
  mk('a', [['y', 1.0, 1.2], ['yo', 1.25, 1.45], ['le', 1.5, 1.7], ['pregunto', 1.75, 3.4]]),
  mk('b', [['por', 3.6, 3.9], ['qué', 3.95, 4.6]]),
  mk('c', [['corazón', 7.0, 8.4]]),
];
const DUR = 9.5;
const BEATS = Array.from({ length: 19 }, (_, i) => i * 0.5);
const FINISHER = { mode: 'typing', symbol: '-', custom: '', keepMark: false };
const TYPING: Op2Finisher = { mode: 'typing', sym: '-', keepMark: false };
const USER = {
  v: OP2_VERSION,
  palette: 'custom',
  bgDark: '#222222',
  bgLight: '#AFD3F5',
  symbol: true,
  symbolShape: 'star-n',
  symbolPoints: 7,
  decoOn: true,
  decoPair: 'tlbr',
  decoMode: 'stay',
  decoShape: 'star',
  decoPlacement: 'peek',
  wmText: '@sp3d_up',
  wmEvery: 1,
};
const style = (o: Record<string, unknown> = {}) => ({ ...presetDefaults('ourplaylist-v2'), ourplaylist2: { ...USER, ...o }, finisher: FINISHER }) as LyricStyleConfig;

type Sym = 'tl' | 'br' | 'star';
interface Pose { sign: number; phi: number; colors: Set<string> }
/** One frame through a recording canvas: each symbol's transform sign, screen angle and paint colours. */
function frame(st: LyricStyleConfig, t: number) {
  const props: Record<string | symbol, unknown> = { fillStyle: '#000', strokeStyle: '#000', font: '10px sans-serif', globalAlpha: 1 };
  const out: Partial<Record<Sym, Pose>> = {};
  const log: string[] = [];
  let tf: number[] = [1, 0, 0, 1, 0, 0];
  let cur: Sym | null = null;
  let bg = '';
  const decoMirror = ourplaylist2Settings(st).decoMirror;
  const note = (k: 'fillStyle' | 'strokeStyle') => {
    if (cur && out[cur] && typeof props[k] === 'string' && (props.globalAlpha as number) > 0) out[cur]!.colors.add(String(props[k]).toUpperCase());
  };
  const api: Record<string, unknown> = {
    setTransform: (...m: number[]) => {
      tf = m.length === 6 ? m : [1, 0, 0, 1, 0, 0];
      cur = null;
      log.push('T' + tf.map((x) => x.toFixed(4)).join(','));
    },
    rotate: (a: number) => {
      log.push('R' + a.toFixed(6));
      const [sa, , , , e, f] = tf;
      if (Math.abs(sa) !== 1) return;
      // 'tl' / 'br' = the top / bottom corner symbol (with 'Switch corners' they move to TR / BL on
      // the next line); a right-hand corner is drawn as the left one's mirror image, so its sign is
      // read relative to that
      const corner = e < W * 0.3 || e > W * 0.7;
      const which: Sym | null = corner && f < H * 0.4 ? 'tl' : corner && f > H * 0.6 ? 'br' : Math.abs(e - W / 2) < W * 0.12 && f > H * 0.5 ? 'star' : null;
      if (!which || out[which]) return;
      cur = which;
      const side = which !== 'star' && e > W / 2 && decoMirror ? -1 : 1;
      out[which] = { sign: sa * side, phi: sa * a, colors: new Set() };
    },
    fillRect: () => {
      if (!bg) bg = String(props.fillStyle).toUpperCase();
      else note('fillStyle');
    },
    fill: () => (note('fillStyle'), log.push('F' + String(props.fillStyle))),
    stroke: () => (note('strokeStyle'), log.push('S' + String(props.strokeStyle))),
    fillText: (s: string, x: number, y: number) => log.push(`X${s}@${x.toFixed(2)},${y.toFixed(2)}:${String(props.fillStyle)}`),
    strokeText: () => undefined,
    measureText: (s: string) => ({ width: s.length * 9, actualBoundingBoxAscent: 12, actualBoundingBoxDescent: 3, actualBoundingBoxLeft: 0, actualBoundingBoxRight: s.length * 9 }),
    getTransform: () => ({ a: tf[0], b: tf[1], c: tf[2], d: tf[3], e: tf[4], f: tf[5] }),
    createPattern: () => ({ setTransform: () => undefined }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h }),
  };
  const ctx = new Proxy({}, { get: (_t, k) => (k in api ? api[k as string] : k in props ? props[k] : () => undefined), set: (_t, k, v) => ((props[k] = v), true), has: () => true });
  renderOurplaylist2Frame({ ctx: ctx as never, width: W, height: H, timeSec: t, lyrics: SONG, style: st, durationSec: DUR, beats: BEATS } as never);
  return { out, bg, log };
}

/** The 7-point star rasterised at screen angle phi (mirrored when sign < 0) on a 96 x 96 grid. */
function starMask(phi: number, sign: number): Uint8Array {
  const pts = op2StarPoints(7, 44, 22, 0).map(([x, y]) => [x * sign, y] as [number, number]).map(([x, y]) => [x * Math.cos(phi) - y * Math.sin(phi), x * Math.sin(phi) + y * Math.cos(phi)] as [number, number]);
  const N = 96;
  const m = new Uint8Array(N * N);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = i - N / 2 + 0.5;
      const y = j - N / 2 + 0.5;
      let inside = false;
      for (let a = 0, b = pts.length - 1; a < pts.length; b = a++) {
        const [xa, ya] = pts[a];
        const [xb, yb] = pts[b];
        if (ya > y !== yb > y && x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) inside = !inside;
      }
      m[j * N + i] = inside ? 1 : 0;
    }
  return m;
}
const maskDiff = (a: Uint8Array, b: Uint8Array) => {
  let d = 0;
  let n = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) d++;
    if (a[i] || b[i]) n++;
  }
  return d / Math.max(1, n);
};

test('opFlipPose: one sign toggle per flip, spin keeps its speed and direction between flips, symmetric shapes jump half a point', () => {
  const spin = 0.4;
  const phi0 = (t: number) => spin * t + 0.1;
  const times = [1, 1.3, 2.05, 4];
  for (const id of ['star-n', 'star', 'spike-burst', 'moon']) {
    let prev = opFlipPose(times, 0, phi0, id, 7);
    for (let t = 0.01; t < 5; t += 0.01) {
      const p = opFlipPose(times, t, phi0, id, 7);
      const flipped = times.filter((x) => x > t - 0.01 + 1e-9 && x <= t + 1e-9).length;
      assert.equal(p.count - prev.count, flipped);
      if (!flipped) assert.ok(Math.abs(p.phi - prev.phi - spin * 0.01) < 1e-9, `${id} ${t}: smooth spin`);
      else if (id === 'moon') {
        // a true horizontal mirror of the pose at the flip: angle -> -angle
        const at = times.find((x) => x > t - 0.01 && x <= t + 1e-9)!;
        const before = opFlipPose(times, at - 1e-7, phi0, id).phi;
        assert.ok(Math.abs(opFlipPose(times, at, phi0, id).phi + before) < 1e-5);
      } else assert.ok(Math.abs(p.phi - prev.phi - spin * 0.01 - opSymbolPeriod(id, 7) / 2) < 1e-9, `${id}: half a point`);
      prev = p;
    }
  }
});

test("the user's case (16:9, corner stars TL + BR, 7-point star, pre- -> pregun- -> pregunto): every step mirrors every symbol once, visibly, in the inverted colours, at 24 / 30 / 60 fps", () => {
  for (const [mode, decoMode] of [['smart', 'stay'], ['step', 'stay'], ['screen', 'stay'], ['smart', 'switch']] as const) {
    const st = style({ invertMode: mode, flipOnWords: mode !== 'screen', decoMode });
    const s = ourplaylist2Settings(st);
    const plan = buildOp2Plan(SONG, s, DUR, TYPING, BEATS);
    const col = op2Colors(s);
    // the finisher's syllable steps are in the plan
    const texts = plan.lines[0].steps.map((x) => x.part);
    for (const p of ['pre-', 'pregun-', 'pregunto']) assert.ok(texts.includes(p), `${mode}: step "${p}" in ${texts.join(' | ')}`);
    if (mode !== 'screen') assert.deepEqual(plan.mirrors, plan.flips, `${mode}: the symbols mirror exactly when the colours invert`);
    for (const fps of [24, 30, 60]) {
      let prev: { out: Partial<Record<Sym, Pose>> } | null = null;
      let prevT = 0;
      let prevKey = '';
      const stepDiffs: number[] = [];
      let maxSmoothDiff = 0;
      let toggles = 0;
      for (let f = Math.ceil(0.9 * fps); f < (DUR - 0.6) * fps; f++) {
        const t = f / fps;
        const fr = frame(st, t);
        const tone = op2ToneAt(plan, t, s.startDark);
        const ink = (tone === 'dark' ? col.bgLight : col.bgDark).toUpperCase();
        const bg = (tone === 'dark' ? col.bgDark : col.bgLight).toUpperCase();
        assert.equal(fr.bg, bg, `${mode}@${fps} ${t.toFixed(3)}: background`);
        for (const k of ['tl', 'br', 'star'] as Sym[]) {
          const p = fr.out[k];
          assert.ok(p, `${mode}@${fps} ${t.toFixed(3)}: ${k} drawn`);
          for (const c of p!.colors) assert.equal(c, ink, `${mode}@${fps} ${t.toFixed(3)}: ${k} in the inverted (text) colour`);
        }
        const line = op2LineAt(plan, t);
        const key = line ? `${line.index}:${op2Visible(line, t).text}` : '';
        if (prev) {
          const n = plan.mirrors.filter((x) => x > prevT + 1e-9 && x <= t + 1e-9).length;
          assert.ok(n <= 1, 'never two steps on one frame');
          for (const k of ['tl', 'br', 'star'] as Sym[]) {
            const a: Pose = prev.out[k]!;
            const b: Pose = fr.out[k]!;
            // the transform sign toggles exactly once per step, never between steps
            assert.equal(a.sign !== b.sign, n === 1, `${mode}@${fps} ${t.toFixed(3)}: ${k} sign ${a.sign} -> ${b.sign} with ${n} step(s)`);
          }
          if (n === 1) toggles++;
          // every visible lyric change ("pre-" -> "pregun-") is a step, so it flips the symbols
          if (key && prevKey && key !== prevKey) assert.equal(n, 1, `${mode}@${fps} ${t.toFixed(3)} "${key}": text changed with a mirror`);
          const d = maskDiff(starMask(prev.out.star!.phi, prev.out.star!.sign), starMask(fr.out.star!.phi, fr.out.star!.sign));
          if (n === 1) stepDiffs.push(d);
          else maxSmoothDiff = Math.max(maxSmoothDiff, d);
        }
        prev = fr;
        prevT = t;
        prevKey = key;
      }
      const expected = plan.mirrors.filter((x) => x > Math.ceil(0.9 * fps) / fps + 1e-9 && x < DUR - 0.6 - 1 / fps).length;
      assert.ok(Math.abs(toggles - expected) <= 1, `${mode}@${fps}: ${toggles} toggles for ${expected} steps`);
      // the small star visibly changes on every step (points -> gaps), far more than one frame of spin
      const minStep = Math.min(...stepDiffs);
      assert.ok(minStep > 0.35, `${mode}@${fps}: weakest step change ${minStep.toFixed(3)}`);
      console.log(`star diff ${mode}/${decoMode}@${fps}: step min ${minStep.toFixed(3)}, spin max ${maxSmoothDiff.toFixed(3)}, toggles ${toggles}`);
      assert.ok(minStep > 4 * maxSmoothDiff, `${mode}@${fps}: step ${minStep.toFixed(3)} vs spin ${maxSmoothDiff.toFixed(3)}`);
    }
  }
});

test('preview == export: the same time draws the same frame at 24 / 30 / 60 fps and in any order (no state between frames)', () => {
  const st = style();
  const times = Array.from({ length: 50 }, (_, k) => k / 6); // on the 24, 30 and 60 fps grids
  const seq = new Map<number, string>();
  for (const fps of [60, 30, 24]) {
    for (let f = 0; f < 9 * fps; f++) {
      const t = f / fps;
      const k = Math.round(t * 6);
      if (Math.abs(k / 6 - t) > 1e-9) continue;
      const log = frame(st, t).log.join('|');
      if (seq.has(k)) assert.equal(log, seq.get(k), `t=${t}: ${fps} fps == 60 fps`);
      else seq.set(k, log);
    }
  }
  // scrubbing (the preview seeks anywhere) draws the same as the sequential export
  for (const t of [...times].reverse()) assert.equal(frame(st, t).log.join('|'), seq.get(Math.round(t * 6)));
});

test("toggle off: no symbol ever mirrors; an old once-per-screen save moves to Smart and mirrors on steps", () => {
  const off = style({ mirrorOnSteps: false });
  for (let t = 0.9; t < 9; t += 0.05) {
    const fr = frame(off, t);
    assert.equal(fr.out.star?.sign, 1);
    assert.equal(fr.out.tl?.sign, 1);
  }
  // the user's likely save: older version, word swap off (= Per screen)
  for (const old of [{ v: 13, flipOnWords: false }, { v: 14, invertMode: 'screen', flipOnWords: false }, { v: 12 }]) {
    const s = ourplaylist2Settings({ ...presetDefaults('ourplaylist-v2'), ourplaylist2: { ...USER, ...old } } as never);
    assert.equal(s.invertMode, 'smart', JSON.stringify(old));
    assert.equal(s.mirrorOnSteps, true);
  }
});
