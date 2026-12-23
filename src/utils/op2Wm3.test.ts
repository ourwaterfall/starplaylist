/**
 * ourplaylist v2 v14 watermarks + symbol mirror (2026-12-23, the user):
 *  - Watermark v1 and v2 each on Normal words / Big words / Both, with their own cadence;
 *  - tidy random spots (shuffle-bag): never off frame, never on the spinning star, never the same spot
 *    twice in a row, evenly spread, seeded (preview = export); v2 keeps the reference spot;
 *  - entry / exit animations (ease-out cubic, the exit mirrors the entry);
 *  - the spinning symbol mirrors exactly once on every reveal step, with the colour swap.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  OP2_MIN_REVEAL_GAP,
  OP2_WM2,
  OP2_WM_ANIMS,
  buildOp2Plan,
  op2EaseOut,
  op2LineAt,
  op2MirrorCount,
  OP2_VERSION,
  op2Mirrored,
  op2ToneAt,
  op2Visible,
  op2Wm1BigSpots,
  op2Wm1NormalSpots,
  op2Wm2Layout,
  op2Wm2Spots,
  op2WmAnimProgress,
  op2WmBagOrder,
  op2WmChoose,
  op2WmInstances,
  op2WmSpotFits,
  ourplaylist2Settings,
  type Op2Box,
  type Op2Finisher,
  type Op2WmPos,
} from './ourplaylist2Style';
import { renderOurplaylist2Frame } from './ourplaylist2Renderer';
import { presetDefaults } from './styleSettings';

const S = (o: Record<string, unknown> = {}) => ourplaylist2Settings({ ourplaylist2: { v: 14, ...o } } as never);
const mk = (id: string, text: string, t0: number, step: number): LyricLine => {
  const ws = text.split(' ');
  return { id, text, start: t0, end: t0 + ws.length * step, words: ws.map((w, k) => ({ text: w, start: t0 + k * step, end: t0 + (k + 1) * step - 0.02 })) } as LyricLine;
};
function rnd(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

// ---- defaults and migration ----------------------------------------------------------------------

test('defaults: text blank, v1 on normal lines with a cut, v2 on big words at random spots with a cut, mirror on; old saves keep their look', () => {
  const d = S();
  assert.equal(d.wmText, '');
  assert.equal(d.wmMode, 'v1');
  assert.equal(d.wmTarget, 'normal');
  assert.equal(d.wmAnim, 'none');
  assert.equal(d.wm2Target, 'big');
  assert.equal(d.wm2Place, 'random');
  assert.equal(d.wm2Anim, 'none');
  assert.equal(d.mirrorOnSteps, true);
  assert.equal(ourplaylist2Settings(null).wm2Place, 'random', 'a new project');
  const old = ourplaylist2Settings({ ourplaylist2: { v: 13, wmMode: 'v2', wmSize: 140, wmText: '@me' } } as never);
  assert.equal(old.wm2Place, 'reference', 'a v13 save keeps the one reference spot');
  assert.equal(old.wm2Size, 140, 'and its size');
  assert.equal(old.wm2Target, 'big');
  assert.equal(old.wmTarget, 'normal');
  assert.equal(S({ wmAnim: 'nope', wm2Target: 'x', wmAnimMs: 5 }).wmAnim, 'none');
  assert.equal(S({ wmAnimMs: 5 }).wmAnimMs, 80);
});

// ---- spots ---------------------------------------------------------------------------------------

const W = 1280;
const H = 720;
const M = 0.03 * 720;
function v2Spots(r: () => number): { spots: Op2WmPos[]; w: number; hc: number } {
  const ww = 120 + r() * 1000;
  const cx = W / 2;
  const cap = 120 + r() * 300;
  const word = { x0: cx - ww / 2, x1: cx + ww / 2, top: H / 2 - cap / 2, baseline: H / 2 + cap / 2 };
  const hc = OP2_WM2.cap * cap * (0.4 + r() * 2.1);
  // any handle that can fit the frame at all (a 64-character handle at 250 % cannot)
  const w = Math.min(hc * (4 + r() * 10), 0.8 * (W - 2 * M));
  return { spots: op2Wm2Spots(word, w, hc, W, M), w, hc };
}

test('Watermark v2 spots: the reference spot is one of them (same as v13), 3 x 3 grid, the band always covers the handle', () => {
  const word = { x0: 72, x1: 1206, top: 189, baseline: 568 };
  const ref = op2Wm2Spots(word, 488, 65, 1280)[0];
  const v13 = op2Wm2Layout(word, 488, 65, 1280);
  assert.equal(ref.id, 'ref');
  assert.ok(Math.abs(ref.x - v13.x) < 1e-6 && Math.abs(ref.y - v13.y) < 1e-6);
  const r = rnd(5);
  for (let i = 0; i < 300; i++) {
    const { spots, w, hc } = v2Spots(r);
    assert.equal(spots.length, 10);
    assert.equal(new Set(spots.map((s) => s.id)).size, 10);
    for (const s of spots) {
      assert.ok(s.band!.x0 <= s.x + 1e-9 && s.band!.x1 >= s.x + w - 1e-9, 'band covers the handle across');
      assert.ok(s.band!.y0 <= s.y - hc + 1e-9 && s.band!.y1 >= s.y, 'band covers the handle up and down');
    }
  }
});

test('random spots: never off frame, never on the star, never the same spot twice in a row, evenly spread, deterministic', () => {
  const r = rnd(11);
  const star: Op2Box = { x0: W / 2 - 60, x1: W / 2 + 60, y0: 600, y1: 715 };
  for (const kind of ['v2', 'v1big', 'v1normal'] as const) {
    let prev: string | null = null;
    const used = new Map<string, number>();
    for (let slot = 0; slot < 400; slot++) {
      let spots: Op2WmPos[];
      let text: Op2Box | null = null;
      if (kind === 'v2') spots = v2Spots(r).spots;
      else {
        const ww = 100 + r() * 1000;
        const cap = kind === 'v1big' ? 150 + r() * 250 : 50 + r() * 30;
        const word = { x0: W / 2 - ww / 2, x1: W / 2 + ww / 2, top: H / 2 - cap / 2, baseline: H / 2 + cap / 2, bottom: H / 2 + cap / 2 + 4 };
        text = { x0: word.x0, x1: word.x1, y0: word.top, y1: word.bottom };
        const w = 80 + r() * 200;
        spots = kind === 'v1big' ? op2Wm1BigSpots(word, w, 20, 6, 'around', false) : op2Wm1NormalSpots(text, w, 14, 4, 8, word.baseline + 25);
      }
      const inp: Parameters<typeof op2WmChoose>[0] = { spots, mode: 'random', seed: 3, slot, prevId: prev, W, H, margin: M, avoid: [star], text, pad: 6 };
      const a = op2WmChoose(inp);
      assert.deepEqual(op2WmChoose(inp), a, 'deterministic');
      assert.ok(a.box.x0 >= M - 1e-6 && a.box.x1 <= W - M + 1e-6 && a.box.y0 >= M - 1e-6 && a.box.y1 <= H - M + 1e-6, `${kind} slot ${slot} on frame`);
      if (a.fitted) {
        assert.ok(op2WmSpotFits(a, { W, H, margin: M, avoid: [star], text, pad: 6 }));
        assert.notEqual(a.id, prev, `${kind} slot ${slot}: same spot twice in a row`);
      }
      prev = a.id;
      used.set(a.id, (used.get(a.id) ?? 0) + 1);
    }
    assert.ok(used.size >= 5, `${kind}: spread over ${used.size} spots`);
  }
  // a clean bag: every spot exactly once per round of n
  for (const n of [2, 6, 7, 8, 10]) {
    for (let bag = 0; bag < 20; bag++) {
      const round = Array.from({ length: n }, (_, i) => op2WmBagOrder(9, bag * n + i, n)[0]);
      assert.deepEqual([...round].sort((x, y) => x - y), Array.from({ length: n }, (_, i) => i), `n ${n} bag ${bag}`);
    }
    for (let slot = 1; slot < 300; slot++) assert.notEqual(op2WmBagOrder(9, slot, n)[0], op2WmBagOrder(9, slot - 1, n)[0], `n ${n}: no repeat at the bag seam ${slot}`);
  }
  // re-roll changes the pattern
  const a = Array.from({ length: 10 }, (_, i) => op2WmBagOrder(1, i, 10)[0]).join();
  const b = Array.from({ length: 10 }, (_, i) => op2WmBagOrder(2, i, 10)[0]).join();
  assert.notEqual(a, b);
});

test('reference placement: the reference spot every time while it fits', () => {
  const r = rnd(2);
  for (let slot = 0; slot < 50; slot++) {
    const { spots } = v2Spots(r);
    const a = op2WmChoose({ spots, mode: 'ref', seed: 1, slot, prevId: 'ref', W, H, margin: M });
    if (op2WmSpotFits(spots[0], { W, H, margin: M })) assert.equal(a.id, 'ref');
  }
});

// ---- targets and cadence -------------------------------------------------------------------------

const SONG = [
  mk('a', 'one two three', 0.5, 0.3),
  mk('b', 'cannibal criminal animal', 2, 0.5),
  mk('c', 'four five six', 4, 0.3),
  mk('d', 'eat you up now', 5.5, 0.4),
  mk('e', 'seven eight', 8, 0.3),
  mk('f', 'hold me closer', 9, 0.4),
  mk('g', 'nine ten', 11, 0.3),
  mk('h', 'never stop the music', 12, 0.4),
];

test('targets: Normal / Big / Both for v1 and v2, every-N cadence on each, big words counted across screens', () => {
  const plan = buildOp2Plan(SONG, S(), 16);
  const normals = plan.lines.filter((l) => !l.big).length;
  const bigWords = plan.lines.filter((l) => l.big).reduce((n, l) => n + l.words.length, 0);
  for (const mode of ['v1', 'v2'] as const) {
    for (const target of ['normal', 'big', 'both'] as const) {
      for (const n of [1, 2, 3, 4]) {
        const s = S(mode === 'v1' ? { wmMode: 'v1', wmTarget: target, wmEvery: n, wm1BigEvery: n } : { wmMode: 'v2', wm2Target: target, wm2Every: n, wmBigEvery: n });
        const inst = op2WmInstances(plan, s);
        const nN = inst.filter((x) => x.kind === 'normal').length;
        const nB = inst.filter((x) => x.kind === 'big').length;
        assert.equal(nN, target === 'big' ? 0 : Math.floor(normals / n), `${mode} ${target} every ${n}: normal`);
        assert.equal(nB, target === 'normal' ? 0 : Math.floor(bigWords / n), `${mode} ${target} every ${n}: big`);
        for (const x of inst) {
          const l = plan.lines[x.line];
          assert.equal(l.big, x.kind === 'big');
          assert.ok(x.t1 > x.t0 && x.t0 >= l.start && x.t1 <= l.end + 1e-9);
          if (x.kind === 'big') {
            const last = l.steps.filter((st) => st.w === x.word).pop()!;
            assert.equal(x.t0, last.t, 'from the word\'s complete step');
          } else assert.equal(x.t0, l.doneAt, 'from the line\'s last step');
        }
        // slots count per kind
        assert.deepEqual(inst.filter((x) => x.kind === 'big').map((x) => x.slot), Array.from({ length: nB }, (_, i) => i));
      }
    }
  }
  assert.equal(op2WmInstances(plan, S({ wmEvery: 0 })).length, 0, 'v1 every 0 = never');
});

/** Text drawn in one frame plus rectangles (canvas stub). */
function frame(style: LyricStyleConfig, lyrics: LyricLine[], t: number, dur = 16) {
  const texts: Array<{ text: string; x: number; y: number; alpha: number }> = [];
  const rects: Array<{ fill: string; x: number; y: number; w: number; h: number }> = [];
  const props: Record<string | symbol, unknown> = { fillStyle: '#000', strokeStyle: '#000', font: '10px sans-serif', globalAlpha: 1 };
  let tf = [1, 0, 0, 1, 0, 0];
  const scales: number[] = [];
  const api: Record<string, unknown> = {
    fillRect: (x: number, y: number, w: number, h: number) => rects.push({ fill: String(props.fillStyle).toUpperCase(), x, y, w, h }),
    fillText: (text: string, x: number, y: number) => texts.push({ text, x: x + tf[4], y: y + tf[5], alpha: Number(props.globalAlpha) }),
    setTransform: (...m: number[]) => {
      tf = m.length === 6 ? m : [1, 0, 0, 1, 0, 0];
      // v16: symbols are mirrored with an x-scale of -1 in their own transform (opApplyPose)
      if (m.length === 6 && m[0] === -1) scales.push(-1);
    },
    translate: (x: number, y: number) => ((tf[4] += x), (tf[5] += y)),
    scale: (x: number) => scales.push(x),
    measureText: (s: string) => ({ width: s.length * 5, actualBoundingBoxAscent: 7, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: s.length * 5 }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    createPattern: () => ({ setTransform: () => undefined }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h }),
  };
  const ctx = new Proxy({}, { get: (_t, k) => (k in api ? api[k as string] : k in props ? props[k] : () => undefined), set: (_t, k, v) => ((props[k] = v), true), has: () => true });
  renderOurplaylist2Frame({ ctx: ctx as never, width: W, height: H, timeSec: t, lyrics, style, durationSec: dur } as never);
  return { texts, rects, scales };
}

test('renderer: v1 on big + normal and v2 random spots draw the handle exactly over their instances, on frame, the same on every visit', () => {
  for (const o of [
    { wmMode: 'v1', wmTarget: 'both', wmEvery: 1, wm1BigEvery: 1 },
    { wmMode: 'v2', wm2Target: 'both', wm2Every: 1, wmBigEvery: 1 },
    { wmMode: 'v1', wmTarget: 'big', wmPlace: 'around', wm1BigEvery: 1 },
  ]) {
    const style = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: { v: 14, wmText: '@test', stretchOn: false, ...o } } as LyricStyleConfig;
    const s = ourplaylist2Settings(style);
    const plan = buildOp2Plan(SONG, s, 16);
    const inst = op2WmInstances(plan, s);
    assert.ok(inst.length > 4);
    const seen = new Map<number, string>();
    for (let f = 0; f < 16 * 30; f++) {
      const t = f / 30;
      const hits = frame(style, SONG, t).texts.filter((x) => x.text.includes('@test'));
      const want = inst.filter((x) => t >= x.t0 && t < x.t1 && op2LineAt(plan, t)?.index === x.line);
      assert.equal(hits.length, want.length, `${JSON.stringify(o)} at ${t.toFixed(3)}`);
      for (const h of hits) {
        assert.ok(h.x >= 0 && h.x <= W && h.y >= 0 && h.y <= H, 'on frame');
        const k = want[0];
        const key = `${h.x.toFixed(3)},${h.y.toFixed(3)}`;
        if (seen.has(k.slot * 10 + (k.kind === 'big' ? 1 : 0))) assert.equal(seen.get(k.slot * 10 + (k.kind === 'big' ? 1 : 0)), key, 'no jitter: same spot every frame');
        seen.set(k.slot * 10 + (k.kind === 'big' ? 1 : 0), key);
      }
    }
    // seeking back gives the same spots (preview = export)
    for (const x of inst) {
      const t = (x.t0 + x.t1) / 2;
      const a = frame(style, SONG, t).texts.find((y) => y.text.includes('@test'));
      const b = frame(style, SONG, t).texts.find((y) => y.text.includes('@test'));
      assert.deepEqual(a, b);
    }
  }
});

test('renderer: every animation draws in and out (a cut for None), and the type-on grows letter by letter', () => {
  for (const anim of OP2_WM_ANIMS) {
    const style = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: { v: 14, wmText: '@test', wmMode: 'v2', wm2Target: 'big', wmBigEvery: 1, wm2Anim: anim, wm2AnimMs: 300, stretchOn: false } } as LyricStyleConfig;
    const s = ourplaylist2Settings(style);
    const plan = buildOp2Plan(SONG, s, 16);
    const x = op2WmInstances(plan, s).find((i) => i.t1 - i.t0 > 0.5)!;
    const mid = frame(style, SONG, (x.t0 + x.t1) / 2).texts.find((y) => y.text.includes('@test'));
    assert.ok(mid && mid.alpha === 1, `${anim}: fully in in the middle`);
    if (anim === 'type') {
      const early = frame(style, SONG, x.t0 + 0.02).texts.find((y) => y.text.length && '@test'.startsWith(y.text));
      assert.ok(early && early.text.length < 5, 'type-on starts with fewer letters');
    }
    if (anim === 'fade') {
      const early = frame(style, SONG, x.t0 + 0.02).texts.find((y) => y.text === '@test');
      assert.ok(early && early.alpha > 0 && early.alpha < 1);
    }
  }
});

test('animation curves: ease-out cubic, monotonic in, mirrored out, cut for None, never longer than half the time shown', () => {
  for (let i = 1; i <= 100; i++) assert.ok(op2EaseOut(i / 100) >= op2EaseOut((i - 1) / 100));
  assert.equal(op2EaseOut(0), 0);
  assert.equal(op2EaseOut(1), 1);
  for (const anim of OP2_WM_ANIMS) {
    for (const [t0, t1, ms] of [[1, 3, 300], [1, 1.2, 1000], [0, 0.05, 80]] as const) {
      const xs = Array.from({ length: 401 }, (_, k) => t0 - 0.01 + ((t1 - t0 + 0.02) * k) / 400);
      const ps = xs.map((t) => op2WmAnimProgress(t, t0, t1, ms, anim));
      assert.equal(op2WmAnimProgress(t0 - 1e-6, t0, t1, ms, anim), 0);
      assert.equal(op2WmAnimProgress(t1, t0, t1, ms, anim), 0);
      assert.equal(op2WmAnimProgress((t0 + t1) / 2, t0, t1, ms, anim), 1, `${anim} full in the middle`);
      const midK = ps.indexOf(1);
      for (let k = 1; k <= midK; k++) assert.ok(ps[k] >= ps[k - 1] - 1e-12, `${anim}: in is monotonic`);
      for (let k = ps.lastIndexOf(1) + 1; k < ps.length; k++) assert.ok(ps[k] <= ps[k - 1] + 1e-12, `${anim}: out is monotonic`);
      // the exit mirrors the entry
      const d = Math.min(ms / 1000, (t1 - t0) / 2) * 0.5;
      assert.ok(Math.abs(op2WmAnimProgress(t0 + d, t0, t1, ms, anim) - op2WmAnimProgress(t1 - d, t0, t1, ms, anim)) < 1e-9);
      if (anim === 'none') assert.ok(ps.every((p) => p === 0 || p === 1));
    }
  }
});

// ---- symbol mirror + colour swap on every step ---------------------------------------------------

const FAST: LyricLine[] = [
  mk('a', 'example everybody wonderful', 0.5, 0.35),
  mk('b', 'beautiful extraordinary nothing', 2.0, 0.22),
  mk('c', 'incredible unbelievable', 3.5, 0.14),
  mk('d', 'a b c d', 4.4, 0.02),
  mk('e', 'cannibal criminal', 4.6, 0.2),
  mk('f', 'remember tomorrow', 5.5, 0.5),
];
const FIN: Op2Finisher[] = [
  { mode: 'none', sym: '', keepMark: false },
  { mode: 'typing', sym: '-', keepMark: false },
  { mode: 'line-end', sym: '-', keepMark: false },
];

test('mirror: one toggle per reveal step (= one colour swap per step), never two on one frame, at 24 / 30 / 60 fps, normal + big + stretch frames', () => {
  for (const fin of FIN) {
    for (const reveal of ['syllable', 'word'] as const) {
      const s = S({ flipOnWords: true, reveal, stretchOn: true, stretchBig: true });
      const plan = buildOp2Plan(FAST, s, 8, fin);
      const steps = plan.lines.reduce((n, l) => n + l.steps.length, 0);
      assert.equal(plan.mirrors.length, steps, 'one mirror toggle per step');
      assert.equal(plan.flips.length, steps, 'one colour swap per step');
      for (let i = 1; i < plan.mirrors.length; i++) assert.ok(plan.mirrors[i] - plan.mirrors[i - 1] >= OP2_MIN_REVEAL_GAP - 1e-9);
      assert.deepEqual(plan.mirrors, plan.flips, 'the symbol mirrors exactly when the colours swap');
      for (const fps of [24, 30, 60]) {
        let prevKey = '';
        let prevM = op2MirrorCount(plan, -1);
        let prevTone = op2ToneAt(plan, -1, s.startDark);
        let changes = 0;
        for (let f = 0; f < 8 * fps; f++) {
          const t = f / fps;
          const line = op2LineAt(plan, t);
          const key = line ? `${line.index}:${op2Visible(line, t).text}` : '';
          const m = op2MirrorCount(plan, t);
          const tone = op2ToneAt(plan, t, s.startDark);
          assert.ok(m - prevM <= 1, `${fps} fps ${t.toFixed(3)}: ${m - prevM} toggles on one frame`);
          if (key && key !== prevKey) {
            changes++;
            assert.equal(m - prevM, 1, `${fps} fps ${t.toFixed(3)} "${key}": the symbol mirrors on the step`);
            assert.notEqual(tone, prevTone, `${fps} fps ${t.toFixed(3)} "${key}": the colours swap on the step`);
          }
          assert.equal(op2Mirrored(plan, t, true), m % 2 === 1);
          assert.equal(op2Mirrored(plan, t, false), false, 'toggle off: never mirrored');
          prevKey = key;
          prevM = m;
          prevTone = tone;
        }
        assert.ok(changes >= steps - 2, `${fps} fps: ${changes} visible steps of ${steps}`);
      }
    }
  }
});

test('mirror: the renderer flips the symbol with an x-scale of -1 on odd steps', () => {
  const style = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: { v: 14, flipOnWords: true, symbol: true, decoOn: false } } as LyricStyleConfig;
  const plan = buildOp2Plan(FAST, ourplaylist2Settings(style), 8);
  const t1 = plan.mirrors[0] + 0.01;
  const t2 = plan.mirrors[1] + 0.01;
  assert.ok(frame(style, FAST, t1, 8).scales.includes(-1), 'mirrored after the first step');
  assert.ok(!frame(style, FAST, t2, 8).scales.includes(-1), 'back after the second');
  // switched off in a current save (an older save is switched back on once, v17)
  const off = { ...style, ourplaylist2: { ...(style.ourplaylist2 as object), v: OP2_VERSION, mirrorOnSteps: false } } as LyricStyleConfig;
  assert.ok(!frame(off, FAST, t1, 8).scales.includes(-1), 'toggle off');
});
