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
  ML_MATERIALS,
  ML_PATTERNS,
  mlPassAt,
  mlLinePasses,
  mlPatternFor,
  mlRibbon,
  mlShape,
  mlState,
  mlTravel,
  mlVariantFor,
  mlVideoKey,
  mlVideoSeed,
  sanitizeMovingLine,
  type MovingLineSettings,
} from './movingLineFx';
import { ML_FS, ML_VS, mlGlScale, mlStripData } from './movingLineGl';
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
  // Over everything by default; v1 saves (no v) migrate to Over, a v2 save keeps Behind
  assert.equal(MOVING_LINE_DEFAULTS.layer, 'over');
  assert.equal(sanitizeMovingLine({ on: true, layer: 'behind' }).layer, 'over');
  assert.equal(sanitizeMovingLine({ on: true, layer: 'behind', v: 2 }).layer, 'behind');
  assert.equal(sanitizeMovingLine(sanitizeMovingLine({ layer: 'behind', v: 2 })).layer, 'behind');
  const st = ourplaylist2Settings({ ourplaylist2: { v: 21, movingLine: { on: true, material: 'forcefield' } } } as unknown as LyricStyleConfig);
  assert.equal(st.movingLine.on, true);
  // 2026-12-31: Forcefield and Fluid were removed; saved styles load them as Glow, and Star line is selectable
  assert.equal(st.movingLine.material, 'glow');
  assert.equal(sanitizeMovingLine({ material: 'fluid' }).material, 'glow');
  assert.equal(sanitizeMovingLine({ material: 'forcefield' }).material, 'glow');
  assert.equal(sanitizeMovingLine({ material: 'star' }).material, 'star');
  assert.deepEqual([...ML_MATERIALS], ['plain', 'glow', 'star']);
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
  const NP = ML_PATTERNS.length;
  assert.ok(NP >= 28, `${NP} patterns`);
  for (const bagStart of [0, NP, 2 * NP]) {
    const pa = Array.from({ length: NP }, (_, k) => mlPatternFor(ON, a, bagStart + k));
    assert.deepEqual([...pa].sort(), [...ML_PATTERNS].sort(), 'Random uses every pattern once before any repeats');
  }
  const pa = Array.from({ length: NP }, (_, k) => mlPatternFor(ON, a, k));
  const pb = Array.from({ length: NP }, (_, k) => mlPatternFor(ON, b, k));
  assert.notDeepEqual(pa, pb);
  for (let k = 1; k < NP * 3; k++) assert.notEqual(mlPatternFor(ON, a, k), mlPatternFor(ON, a, k - 1));
  // the mirror / direction variant changes every pass and covers all 8 over a song
  const vs = Array.from({ length: 40 }, (_, k) => mlVariantFor(a, k));
  for (let k = 1; k < vs.length; k++) assert.notEqual(vs[k], vs[k - 1]);
  assert.equal(new Set(vs).size, 8);
  // a fixed pattern keeps its shape but still changes direction
  const fixed = { ...ON, pattern: 'doublewave' as const };
  assert.equal(mlShape(fixed, a, 3, W, H).pattern, 'doublewave');
  assert.notEqual(mlShape(fixed, a, 3, W, H).variant, mlShape(fixed, a, 4, W, H).variant);
  // saved v1 patterns map onto the v2 ones
  assert.equal(sanitizeMovingLine({ pattern: 'wave' }).pattern, 'doublewave');
  assert.equal(sanitizeMovingLine({ pattern: 'loop' }).pattern, 'ribbon');
  assert.equal(sanitizeMovingLine({ pattern: 'diagonal' }).pattern, 'comet');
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
        for (let i = 0; i < rb.n; i++) if (rb.hw[i] > 0.05 && rb.v[i] > 0.02 && rb.a[i] > 0.02 && inside(rb.x[i], rb.y[i])) n++;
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

test('silky motion: ease in, constant cruising speed, ease out, no speed jumps (arc-length step)', () => {
  const seed = mlVideoSeed('smooth', 0);
  // the speed profile itself: starts and ends at rest, cruises flat, continuous speed
  const N = 400; // samples of the speed profile
  const vel = Array.from({ length: N }, (_, i) => (mlTravel((i + 1) / N, 0.15, 0.15) - mlTravel(i / N, 0.15, 0.15)) * N);
  assert.ok(vel[0] < 0.05 && vel[N - 1] < 0.05);
  for (let i = 1; i < N; i++) assert.ok(Math.abs(vel[i] - vel[i - 1]) < 0.06, `travel speed jump ${i}`);
  const cruise = vel.slice(Math.round(N * 0.2), Math.round(N * 0.8));
  assert.ok(Math.max(...cruise) - Math.min(...cruise) < 1e-6, 'constant cruising speed');
  for (const pattern of ML_PATTERNS) {
    const s = { ...ON, pattern, exit: 'slide' as const, entry: 'slide' as const };
    const p = mlPassAt(s, plan, 4.31)!;
    const heads: number[] = [];
    for (let f = 0; f <= 240; f++) heads.push(mlState(s, plan, p.start + (p.dur * f) / 241, W, H, seed)!.head);
    const v = heads.slice(1).map((h, i) => h - heads[i]);
    const vmax = Math.max(...v);
    for (let i = 1; i < v.length; i++) assert.ok(Math.abs(v[i] - v[i - 1]) < vmax * 0.06, `${pattern} speed jump at ${i}`);
    // the arc-length samples are evenly spaced
    const sh = mlShape(s, seed, p.k, W, H);
    for (let i = 1; i < sh.n; i += 7) {
      const d = Math.hypot(sh.pts[i * 2] - sh.pts[i * 2 - 2], sh.pts[i * 2 + 1] - sh.pts[i * 2 - 1]);
      assert.ok(d <= sh.step * 1.01 + 1e-6, `${pattern} step ${d}`);
    }
  }
});

test('graceful paths: smooth curvature (no kinks), real curves, and they use most of the frame', () => {
  for (const key of ['a', 'b', 'c', 'd']) {
    const seed = mlVideoSeed(key, 0);
    for (const pattern of ML_PATTERNS) {
      for (let k = 0; k < 4; k++) {
        const sh = mlShape({ ...ON, pattern }, seed, k, W, H);
        // heading every ~6 px along the part on screen; its change per step (curvature) must itself change gradually
        const st = 6;
        const head: number[] = [];
        const vis = (i: number) => sh.pts[i * 2] > -10 && sh.pts[i * 2] < W + 10 && sh.pts[i * 2 + 1] > -10 && sh.pts[i * 2 + 1] < H + 10;
        for (let i = 0; i + st < sh.n; i += st) head.push(vis(i) && vis(i + st) ? Math.atan2(sh.pts[(i + st) * 2 + 1] - sh.pts[i * 2 + 1], sh.pts[(i + st) * 2] - sh.pts[i * 2]) : NaN);
        const turn = head.slice(1).map((h, i) => {
          let d = h - head[i];
          while (d > Math.PI) d -= 2 * Math.PI;
          while (d < -Math.PI) d += 2 * Math.PI;
          return d;
        });
        let maxTurn = 0;
        let maxJerk = 0;
        let total = 0;
        for (let i = 0; i < turn.length; i++) {
          if (Number.isNaN(turn[i]) || (i && Number.isNaN(turn[i - 1]))) continue;
          maxTurn = Math.max(maxTurn, Math.abs(turn[i]));
          total += Math.abs(turn[i]);
          if (i) maxJerk = Math.max(maxJerk, Math.abs(turn[i] - turn[i - 1]));
        }
        assert.ok(maxTurn < 0.35, `${pattern} ${key}/${k}: a kink (${maxTurn.toFixed(3)} rad per 6 px)`);
        assert.ok(maxJerk < 0.06, `${pattern} ${key}/${k}: curvature jumps (${maxJerk.toFixed(3)})`);
        assert.ok(total > 1.2, `${pattern} ${key}/${k}: barely curves (${total.toFixed(2)} rad)`);
        // the on-screen part spans most of the frame
        let x0 = Infinity;
        let x1 = -Infinity;
        let y0 = Infinity;
        let y1 = -Infinity;
        for (let i = 0; i < sh.n; i++) {
          const x = Math.min(W, Math.max(0, sh.pts[i * 2]));
          const y = Math.min(H, Math.max(0, sh.pts[i * 2 + 1]));
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
        }
        assert.ok((x1 - x0) / W > 0.7 && (y1 - y0) / H > 0.55, `${pattern} ${key}/${k}: uses ${((x1 - x0) / W).toFixed(2)} x ${((y1 - y0) / H).toFixed(2)} of the frame`);
      }
    }
  }
});

test('ribbon: the tail tapers to nothing, full width at the head, round cap past the head', () => {
  const seed = mlVideoSeed('rib', 0);
  const s = { ...ON, pattern: 'sweep' as const, entry: 'slide' as const, exit: 'slide' as const };
  const p = mlPassAt(s, plan, 4.31)!;
  const t = p.start + p.dur * 0.5;
  const st = mlState(s, plan, t, W, H, seed)!;
  const rb = mlRibbon(st, s, W, H, t, 2000)!;
  assert.ok(rb.hw[0] < 0.05, 'tail ends at zero width');
  assert.ok(rb.a[0] < 0.01, 'tail ends transparent');
  const half = (s.thickness / 2) * (W / 360);
  assert.ok(rb.hw[rb.n - 1] > half * 0.85 && rb.hw[rb.n - 1] < half * 1.15, `head width ${rb.hw[rb.n - 1]}`);
  for (let i = 1; i < rb.n; i++) assert.ok(Math.abs(rb.hw[i] - rb.hw[i - 1]) < half * 0.05, 'width changes smoothly');
  const data = mlStripData(rb, 4, 1);
  assert.equal(data.length, (rb.n + 1) * 2 * 8);
  const cap = rb.n * 2 * 8;
  assert.ok(data[cap + 6] > rb.hw[rb.n - 1], 'cap vertices sit past the head');
  assert.equal(data[6], 0, 'body vertices are not past the head');
  // full resolution in the preview (the line is thin), export within its budget
  assert.equal(mlGlScale(360, 640, 'medium', false, false), 1);
  assert.equal(mlGlScale(1080, 1920, 'high', true, false), 1);
  assert.ok(mlGlScale(1080, 1920, 'medium', false, true) < 1);
});

test('exits: fade along the length (tail first), dissolve sheds particles along the path, shrink ends in a glowing point', () => {
  const seed = mlVideoSeed('exits', 0);
  const at = (exit: 'fade' | 'dissolve' | 'shrink', f: number) => {
    const s = { ...ON, pattern: 'comet' as const, entry: 'slide' as const, exit };
    const p = mlPassAt(s, plan, 4.31)!;
    const t = p.start + p.dur * f;
    const st = mlState(s, plan, t, W, H, seed)!;
    return { st, rb: mlRibbon(st, s, W, H, t, 2000) };
  };
  const f = at('fade', 0.8);
  assert.ok(f.st.front > 0 && f.rb);
  assert.ok(f.rb!.a[Math.round(f.rb!.n * 0.2)] < f.rb!.a[f.rb!.n - 1], 'the tail fades before the head');
  const d = at('dissolve', 0.75);
  assert.ok(d.st.particles.length > 5, `particles ${d.st.particles.length}`);
  const sh = at('shrink', 0.92);
  assert.ok(sh.st.particles.some((q) => q.hot && q.a > 0.2), 'a glowing point');
});

test('shader source: Plain and Glow materials, analytic anti-aliased edges with a round cap, premultiplied output', () => {
  assert.match(ML_VS, /aRib/);
  for (const k of ['uMat < 0.5', 'uMat < 1.5', 'fwidth(across)', 'length(vec2(across, past))', 'fragColor = vec4(rgb * A, a * A)']) assert.ok(ML_FS.includes(k), k);
  // Forcefield and Fluid were removed (Star line is drawn on the 2D canvas by the Star border code)
  assert.equal(/forcefield|fluid|fbm\(|uMat < 2\.5/.test(ML_FS), false);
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
  assert.equal(diff(base, await frame(napi, { on: false, material: 'star' }, time)), 0, 'off draws nothing');
  for (const material of ['plain', 'glow', 'star'] as const) {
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
