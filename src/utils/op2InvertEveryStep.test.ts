/**
 * ourplaylist v2 settings v15 (2026-12-23, the user: the auto invert must work on the symbols (the
 * 7-point star, the corner symbols) AND the text, and on syllable / word-finisher steps it must still
 * count - every step inverts the background, text, watermark and symbols, and mirrors the star).
 *
 * Root cause: v14 added Auto invert Per screen / Every step / Smart but kept the v11 default 'Per
 * screen' (one inversion per screen), so the user's projects never inverted on syllable steps. v15
 * makes Smart the default (every reveal step while lyrics are sung, the beat in the gaps) and moves
 * every once-per-screen save to it, one time.
 *
 * Checked on the plan and on whole frames drawn by the renderer (the same one the preview and the
 * export call) at 24, 30 and 60 fps: normal lines, big words, first-word stretch frames and word
 * finisher syllable steps (ex- -> exam- -> example).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  OP2_DEFAULTS,
  OP2_MIN_REVEAL_GAP,
  OP2_VERSION,
  buildOp2Plan,
  op2Colors,
  op2LineAt,
  op2MirrorCount,
  op2ToneAt,
  op2Visible,
  ourplaylist2Settings,
  type Op2Finisher,
  type Op2Plan,
} from './ourplaylist2Style';
import { renderOurplaylist2Frame } from './ourplaylist2Renderer';
import { presetDefaults } from './styleSettings';
import { styleNeedsBeats } from './beatStore';
import { sungWindows } from './smartInvert';

const mk = (id: string, text: string, t0: number, step: number): LyricLine => {
  const ws = text.split(' ');
  return { id, text, start: t0, end: t0 + ws.length * step, words: ws.map((w, k) => ({ text: w, start: t0 + k * step, end: t0 + (k + 1) * step - 0.02 })) } as LyricLine;
};
// normal / BIG alternate by screen (bigRule 'alternate'): a, c, e normal; b, d BIG. Long words sung
// at different speeds so the finisher's syllable steps are both slow and under 1/6 s apart. An
// instrumental gap (8.2 -> 11) where Smart inverts on the beat.
const SONG: LyricLine[] = [
  mk('a', 'example remember', 1.0, 0.9),
  mk('b', 'cannibal criminal', 3.0, 0.5),
  mk('c', 'wonderful everybody', 4.4, 0.3),
  mk('d', 'extraordinary', 5.8, 0.6),
  mk('e', 'beautiful tomorrow', 6.8, 0.6),
  mk('f', 'incredible', 11.0, 0.8),
];
const DUR = 13;
const BEATS = Array.from({ length: 26 }, (_, i) => i * 0.5);
const TYPING: Op2Finisher = { mode: 'typing', sym: '-', keepMark: false };
const FINISHER = { mode: 'typing', symbol: '-', custom: '', keepMark: false };
const style = (o: Record<string, unknown> = {}) =>
  ({ ...presetDefaults('ourplaylist-v2'), ourplaylist2: { v: OP2_VERSION, wmText: '@handle', wmEvery: 1, symbol: true, decoOn: true, ...o }, finisher: FINISHER }) as LyricStyleConfig;
const allSteps = (plan: Op2Plan) => plan.lines.flatMap((l) => l.steps.map((x) => x.t));

test('v15: Smart is the default Auto invert (every step while sung + beats in gaps); Per screen stays selectable', () => {
  assert.equal(OP2_VERSION, 20);
  assert.equal(OP2_DEFAULTS.invertMode, 'smart');
  assert.equal(OP2_DEFAULTS.flipOnWords, true);
  assert.equal(OP2_DEFAULTS.mirrorOnSteps, true);
  const fresh = ourplaylist2Settings(null);
  assert.equal(fresh.invertMode, 'smart');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION } } as never).invertMode, 'smart', 'the preset ({ v }) is Smart');
  // picking Per screen (the panel writes the whole settings, stamped v15) sticks: not migrated again
  const picked = ourplaylist2Settings({ ourplaylist2: { ...fresh, invertMode: 'screen', flipOnWords: false } } as never);
  assert.equal(picked.invertMode, 'screen');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { ...picked } } as never).invertMode, 'screen', 'round trip');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { ...fresh, invertMode: 'step', flipOnWords: true } } as never).invertMode, 'step');
  // the beats are worked out for the default (read from the resolved settings, not the raw save)
  assert.equal(styleNeedsBeats(style()), true);
  assert.equal(styleNeedsBeats(style({ invertMode: 'screen', flipOnWords: false })), false);
});

test('v15 migration: every once-per-screen save moves to Smart one time; Every step / Smart saves keep theirs', () => {
  const m = (o: Record<string, unknown>) => ourplaylist2Settings({ ourplaylist2: o } as never);
  // v14 saves written by the panel (whole settings) on the old default
  assert.equal(m({ v: 14, invertMode: 'screen', flipOnWords: false }).invertMode, 'smart');
  assert.equal(m({ v: 14, invertMode: 'screen', flipOnWords: false }).flipOnWords, true);
  // pre-v14 saves: the old 'Swap colours on every word / syllable' switch off (the v11 default), or not saved
  assert.equal(m({ v: 13, flipOnWords: false }).invertMode, 'smart');
  assert.equal(m({ v: 12 }).invertMode, 'smart');
  assert.equal(m({ v: 3, palette: 'plum' }).invertMode, 'smart');
  // the v10 default (word swaps on, turned off by v11) -> Smart
  assert.equal(m({ v: 10, flipOnWords: true, idleFlipSec: 0.55 }).invertMode, 'smart');
  // a save that already inverted on every step keeps it
  assert.equal(m({ v: 13, flipOnWords: true }).invertMode, 'step');
  assert.equal(m({ v: 14, invertMode: 'step', flipOnWords: true }).invertMode, 'step');
  assert.equal(m({ v: 14, invertMode: 'smart', flipOnWords: true, beatsPerInvert: 2 }).invertMode, 'smart');
  assert.equal(m({ v: 14, invertMode: 'smart', flipOnWords: true, beatsPerInvert: 2 }).beatsPerInvert, 2);
  // other settings are untouched by the v15 step
  const kept = m({ v: 14, invertMode: 'screen', flipOnWords: false, palette: 'ink-parchment', mirrorOnSteps: false, symbolPoints: 9 });
  assert.equal(kept.palette, 'ink-parchment');
  // (v17: 'Mirror symbols on each step' is switched back on once for every older save)
  assert.equal(kept.mirrorOnSteps, true);
  assert.equal(kept.symbolPoints, 9);
  // the Effects 'Colour swap on words' switch still works on top: off = Per screen, on = the mode
  assert.equal(m({ ...ourplaylist2Settings(null), flipOnWords: false }).invertMode, 'screen');
  assert.equal(m({ ...ourplaylist2Settings(null), flipOnWords: true }).invertMode, 'smart');
});

test('finisher syllables (ex- -> exam- -> example) and big words: one inversion per step, mirror once per step', () => {
  for (const mode of ['smart', 'step'] as const) {
    for (const reveal of ['syllable', 'word'] as const) {
      const s = ourplaylist2Settings(style({ invertMode: mode, reveal }));
      const plan = buildOp2Plan(SONG, s, DUR, TYPING, BEATS);
      const first = plan.lines[0].steps.filter((x) => x.w === 0).map((x) => x.part);
      assert.deepEqual(first, ['ex-', 'exam-', 'example'], `${mode}/${reveal}: the finisher's steps`);
      assert.ok(plan.lines.some((l) => l.big) && plan.lines.some((l) => !l.big), 'normal and big screens');
      const steps = allSteps(plan);
      // every step is an inversion, and the symbol mirrors exactly then
      for (const t of steps) assert.ok(plan.flips.some((f) => Math.abs(f - t) < 1e-9), `${mode}/${reveal}: inversion on the step at ${t.toFixed(3)}`);
      assert.deepEqual(plan.mirrors, plan.flips, `${mode}/${reveal}: mirror == inversion`);
      for (let i = 1; i < plan.flips.length; i++) assert.ok(plan.flips[i] - plan.flips[i - 1] >= OP2_MIN_REVEAL_GAP - 1e-9, 'never two on one frame');
      // while lyrics are sung the inversions are exactly the steps (count == step count)
      const win = sungWindows(plan.lines.map((l) => ({ start: l.start, sungEnd: Math.max(l.doneAt, ...l.wordTimes.map((w) => w.sungEnd)) })));
      const inSung = (t: number) => win.some(([a, b]) => t >= a - 1e-9 && t <= b);
      assert.equal(plan.flips.filter(inSung).length, steps.length, `${mode}/${reveal}: inversions while sung == steps`);
      if (mode === 'step') assert.equal(plan.flips.length, steps.length, 'Every step: nothing else');
      else assert.ok(plan.flips.some((f) => f > 9.2 && f < 10.8), 'Smart: the beat inverts in the instrumental gap');
    }
  }
});

type Seg = 'bg' | 'text' | 'star' | 'deco';
/** Every colour each part of one frame is painted in, and whether the star is mirrored. */
function frameParts(st: LyricStyleConfig, t: number, beats: number[] | null = BEATS) {
  const W = 360;
  const H = 640;
  const cols: Record<Seg, Set<string>> = { bg: new Set(), text: new Set(), star: new Set(), deco: new Set() };
  let seg: Seg = 'bg';
  let first = true;
  let starMirrored = false;
  const props: Record<string | symbol, unknown> = { fillStyle: '#000', strokeStyle: '#000', font: '10px sans-serif', globalAlpha: 1 };
  const note = (k: 'fillStyle' | 'strokeStyle') => {
    const c = props[k];
    if (typeof c === 'string' && (props.globalAlpha as number) > 0) cols[seg].add(c.toUpperCase());
  };
  const api: Record<string, unknown> = {
    setTransform: (...m: number[]) => {
      if (m.length !== 6) return;
      const [a, , , , e, f] = m;
      if (e === 0 && f === 0) return;
      // the star: centred near the bottom middle; the corner symbols: near a corner; else text / watermark
      seg = Math.abs(e - W / 2) < W * 0.05 && f > H * 0.55 && Math.abs(a) === 1 ? 'star' : (e < W * 0.25 || e > W * 0.75) && (f < H * 0.2 || f > H * 0.8) ? 'deco' : 'text';
      // v16: the star is drawn mirrored with an x-scale of -1 in its own transform (opApplyPose)
      if (seg === 'star' && a === -1) starMirrored = true;
    },
    scale: (x: number) => {
      if (seg === 'star' && x === -1) starMirrored = true;
    },
    fillRect: () => {
      if (first) {
        cols.bg.add(String(props.fillStyle).toUpperCase());
        first = false;
        seg = 'text';
      } else note('fillStyle');
    },
    fill: () => note('fillStyle'),
    stroke: () => note('strokeStyle'),
    fillText: () => note('fillStyle'),
    strokeText: () => note('strokeStyle'),
    measureText: (s: string) => ({ width: s.length * 5, actualBoundingBoxAscent: 7, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: s.length * 5 }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    createPattern: () => ({ setTransform: () => undefined }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h }),
  };
  const ctx = new Proxy({}, { get: (_t, k) => (k in api ? api[k as string] : k in props ? props[k] : () => undefined), set: (_t, k, v) => ((props[k] = v), true), has: () => true });
  renderOurplaylist2Frame({ ctx: ctx as never, width: W, height: H, timeSec: t, lyrics: SONG, style: st, durationSec: DUR, beats } as never);
  return { cols, starMirrored };
}

test('every frame at 24 / 30 / 60 fps: text, watermark, star and corner symbols in the inverted colour; each step inverts and mirrors once', () => {
  for (const mode of ['smart', 'step'] as const) {
    const st = style({ invertMode: mode, stretchOn: true, stretchBig: true });
    const s = ourplaylist2Settings(st);
    const col = op2Colors(s);
    const plan = buildOp2Plan(SONG, s, DUR, TYPING, BEATS);
    const steps = allSteps(plan);
    for (const fps of [24, 30, 60]) {
      let prevKey = '';
      let prevBg = '';
      let prevMirror: boolean | null = null;
      let stepChanges = 0;
      let bgChanges = 0;
      let mirrorChanges = 0;
      let stretchFrames = 0;
      let firstStar = Infinity;
      for (let f = 0; f < DUR * fps; f++) {
        const t = f / fps;
        const { cols, starMirrored } = frameParts(st, t);
        const bg = [...cols.bg][0];
        assert.ok(bg === col.bgDark || bg === col.bgLight, `${mode}@${fps} ${t.toFixed(3)}: bg ${bg}`);
        const ink = (bg === col.bgDark ? col.bgLight : col.bgDark).toUpperCase();
        // the tone the plan says, and every part in the other colour
        assert.equal(bg === col.bgLight ? 'light' : 'dark', op2ToneAt(plan, t, s.startDark));
        if (t > 0.5) assert.deepEqual([...cols.star], [ink], `${mode}@${fps} ${t.toFixed(3)}: star in the inverted colour`);
        assert.deepEqual([...cols.deco].filter((c) => c !== bg.toUpperCase()), [ink], `${mode}@${fps} ${t.toFixed(3)}: corner symbols (holes in the bg colour)`);
        for (const c of cols.text) assert.ok(c === ink || c === bg.toUpperCase(), `${mode}@${fps} ${t.toFixed(3)}: text / watermark ${c} (ink ${ink})`);
        if (cols.star.size) assert.equal(starMirrored, op2MirrorCount(plan, t) % 2 === 1, `${mode}@${fps} ${t.toFixed(3)}: mirrored ${starMirrored} count ${op2MirrorCount(plan, t)}`);
        const line = op2LineAt(plan, t);
        const key = line ? `${line.index}:${op2Visible(line, t).text}` : '';
        if (line && t - line.start < 2 / 30 && !op2Visible(line, t).text.includes(' ')) stretchFrames++;
        if (key && key !== prevKey) {
          stepChanges++;
          assert.notEqual(bg, prevBg, `${mode}@${fps} ${t.toFixed(3)} "${key}": inverts on the step`);
          if (prevMirror !== null) assert.notEqual(starMirrored, prevMirror, `${mode}@${fps} ${t.toFixed(3)} "${key}": star mirrors on the step`);
        }
        if (prevBg && bg !== prevBg) bgChanges++;
        // (the star grows in over the first moments of the song: count it once it is drawn)
        if (cols.star.size && prevMirror !== null && starMirrored !== prevMirror) mirrorChanges++;
        prevKey = key;
        prevBg = bg;
        if (cols.star.size) {
          if (prevMirror === null) firstStar = t;
          prevMirror = starMirrored;
        }
      }
      assert.equal(stepChanges, steps.length, `${mode}@${fps}: every step shows on its own frame`);
      assert.ok(stretchFrames > 0, 'first-word stretch frames covered');
      if (mode === 'step') {
        assert.equal(bgChanges, steps.length, `${mode}@${fps}: inversions == steps`);
        assert.equal(mirrorChanges, steps.length, `${mode}@${fps}: mirrors == steps`);
      } else {
        assert.equal(bgChanges, plan.flips.filter((x) => x > 1e-9 && x < DUR).length, `${mode}@${fps}: one inversion per planned flip (steps + gap beats; one at 0 s is already in frame 0)`);
        // (every inversion once the star is drawn: the 0 s beat lands before it grows in)
        assert.equal(mirrorChanges, plan.mirrors.filter((x) => x > firstStar && x < DUR).length, `${mode}@${fps}: the star mirrors with every inversion`);
        assert.deepEqual(plan.mirrors, plan.flips);
      }
    }
  }
});

test('a migrated v14 Per-screen project now inverts its text and symbols on every finisher syllable (preview = export: no beats yet uses the grid, beats give the same steps)', () => {
  const old = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: { v: 14, invertMode: 'screen', flipOnWords: false }, finisher: FINISHER } as LyricStyleConfig;
  const s = ourplaylist2Settings(old);
  assert.equal(s.invertMode, 'smart');
  const withBeats = buildOp2Plan(SONG, s, DUR, TYPING, BEATS);
  const grid = buildOp2Plan(SONG, s, DUR, TYPING, null);
  assert.deepEqual(allSteps(withBeats), allSteps(grid), 'the steps do not depend on the beats');
  const col = op2Colors(s);
  let prev = '';
  for (const t of plan0Steps(withBeats)) {
    const { cols } = frameParts(old, t + 0.005);
    const bg = [...cols.bg][0];
    const ink = (bg === col.bgDark ? col.bgLight : col.bgDark).toUpperCase();
    assert.notEqual(bg, prev, `step at ${t.toFixed(3)} inverts`);
    assert.deepEqual([...cols.star], [ink]);
    prev = bg;
  }
});
function plan0Steps(plan: Op2Plan): number[] {
  return plan.lines[0].steps.map((x) => x.t);
}
