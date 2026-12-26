/**
 * rain lyrics v1, typography polish (2026-12-26, the user's 16:9 phone screenshots): readable sizes that
 * scale with the frame, letters that never touch, a watermark clear of the text and holding still for
 * the line, the three-way background swap, the simplified panel's mix chips / How often steps, and
 * saved v5 projects migrating without losing their (now hidden) advanced values.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { BASIC_MIN_CAP, RAIN_BASIC_EFFECTS, basicFrameScale, basicLineFit, basicLineLayout, basicWmGap, basicWrap } from './rainBasic';
import {
  RAIN_EFFECTS,
  RAIN_LYRICS_V1_DEFAULTS,
  RAIN_LYRICS_V1_SPEC,
  RAIN_OFTEN_WEIGHT,
  RAIN_WEIGHT_KEYS,
  planRain,
  rainBasicSansFace,
  rainLightAt,
  rainLyricsV1Settings,
  rainMixEffects,
  rainMixToggle,
  rainOftenOf,
  rainShownAt,
  rainSwapPatch,
  rainWeightKey,
  rainWmSpot,
  type RainLyricsV1Settings,
} from './rainLyricsV1Style';

const S = (p: Partial<RainLyricsV1Settings> = {}): RainLyricsV1Settings => ({ ...RAIN_LYRICS_V1_DEFAULTS, ...p });
const L = (ws: Array<[string, number]>, end: number): LyricLine => {
  const words = ws.map(([text, start], i) => ({ text, start, end: ws[i + 1]?.[1] ?? end }));
  return { id: `l${ws[0][1]}`, text: words.map((w) => w.text).join(' '), start: words[0].start, end, words } as unknown as LyricLine;
};
// the user's project ("Play Games"): "Video game lover," and a line sung a word at a time
const LINES: LyricLine[] = [
  L([['Video', 0], ['game', 0.4], ['lover,', 0.8]], 1.8),
  L([['I', 2], ['should', 2.35], ['play', 2.9], ['with', 3.3], ['each', 3.7], ['level', 4.1]], 4.8),
];
// rough advances (em at 1 px) of a bold grotesk, cap 0.71 em, space 0.26 em
const CAP_EM = 0.71;
const SPACE = 0.26;
const adv = (w: string) => w.length * 0.6;
const smallCap = (W: number, H: number, s = S()) => (s.bxSize / 100) * basicFrameScale(W, H);

test('sizes scale with the frame: the same at 16:9 and 9:16, proportional to resolution, far bigger in 16:9 than v5', () => {
  assert.equal(smallCap(1920, 1080), smallCap(1080, 1920));
  assert.ok(Math.abs(smallCap(640, 360) * 3 - smallCap(1920, 1080)) < 1e-9, 'a 3x bigger frame, 3x bigger text');
  // v5 drew 4.6 % of the short side: 50 px on a 1080p 16:9 frame (the tiny "should" in the middle of the frame)
  const v5 = 0.046 * 1080;
  assert.ok(smallCap(1920, 1080) >= 1.7 * v5, `16:9 text grew ${smallCap(1920, 1080) / v5}x`);
  assert.ok(smallCap(1920, 1080) / 1080 >= 0.08, 'a single word is at least 8 % of the frame height in 16:9');
});

test('minimum readable size: a fitted line never shrinks below the floor at 16:9 or 9:16 (default size)', () => {
  const words = ['Video', 'game', 'lover,', 'I', 'should', 'play', 'with', 'each', 'level'];
  for (const [W, H] of [[1920, 1080], [1080, 1920], [1280, 720], [720, 1280]]) {
    for (let n = 1; n <= words.length; n++) {
      const a = words.slice(0, n).map(adv);
      const Lw = basicLineLayout(a, a, SPACE, CAP_EM, W, H, smallCap(W, H), H / 2, 0.86 * W);
      assert.ok(Lw.cap >= BASIC_MIN_CAP * Math.min(W, H), `${W}x${H} n${n}: cap ${Lw.cap.toFixed(1)}`);
      for (const p of Lw.words) assert.ok(p.x - p.w / 2 >= 0 && p.x + p.w / 2 <= W, `${W}x${H} n${n} inside`);
    }
  }
});

test('long lines wrap into even rows: no lone last word ("I should play with each / level")', () => {
  for (const [W, H] of [[1920, 1080], [1080, 1920]]) {
    const ws = ['I', 'should', 'play', 'with', 'each', 'level', 'tonight', 'again'];
    for (let n = 4; n <= ws.length; n++) {
      const a = ws.slice(0, n).map(adv);
      const cap0 = smallCap(W, H) * 1.6;
      const fit = basicLineFit(a, SPACE, CAP_EM, cap0, 0.86 * W);
      const Lw = basicWrap(a, SPACE, CAP_EM, W, H, fit.cap, H / 2, fit.rowW, 1.45, fit.breaks);
      for (const p of Lw.words) assert.ok(p.x - p.w / 2 >= -0.5 && p.x + p.w / 2 <= W + 0.5, `${W}x${H} n${n} row inside`);
      if (Lw.rows < 2) continue;
      const per = new Map<number, number>();
      for (const p of Lw.words) per.set(p.row, (per.get(p.row) ?? 0) + 1);
      // a single word on the last row only when it could not share a row with the word before it
      if ((per.get(Lw.rows - 1) ?? 0) < 2) {
        const px = Lw.px;
        assert.ok((a[n - 1] + a[n - 2] + SPACE) * px > 0.86 * W, `${W}x${H} n${n}: a lone last word that fits beside the one before`);
      }
    }
  }
});

test('letters never touch: no negative tracking, Coolvetica at its own weight (no fake bold)', () => {
  const cool = rainBasicSansFace('coolvetica', '"Coolvetica Rg"');
  assert.equal(cool.weight, 400, 'Coolvetica Rg has one weight; 700 made the browser smear a fake bold');
  assert.ok(cool.family.startsWith('"Coolvetica Rg"'));
  for (const f of [cool, rainBasicSansFace('coolvetica', null), rainBasicSansFace('onest', null), rainBasicSansFace('arial', null), rainBasicSansFace('custom:My Font', null)]) {
    assert.ok(f.tracking >= 0, `${f.family} tracking ${f.tracking}`);
  }
  // without Coolvetica on the device the look-alike Onest keeps its bold weight
  assert.ok(rainBasicSansFace('coolvetica', null).weight >= 600);
});

test('watermark spacing: clear of the text, growing with it, never far; still for the whole line', () => {
  for (const h of [10, 20, 40]) {
    for (const cap of [20, 60, 120, 400]) {
      const g = basicWmGap(h, cap);
      assert.ok(g >= 1.6 * h - 1e-9 && g <= Math.max(1.6 * h, 4 * h) + 1e-9);
    }
    assert.ok(basicWmGap(h, 120) >= basicWmGap(h, 20));
  }
  // under a 16:9 line at the default size: the handle's top sits a full gap below the text, not glued
  const W = 1920;
  const H = 1080;
  const cap = smallCap(W, H);
  const box = { x0: 700, y0: H / 2 - cap / 2, x1: 1220, y1: H / 2 + cap / 2 };
  const h = 0.036 * H * 0.72;
  const gap = basicWmGap(h, cap);
  for (const place of ['jump', 'end', 'centre', 'start'] as const) {
    const p = rainWmSpot(place, box, 7 * h, h, W, H, 0, 1, gap);
    assert.ok(p.y - h / 2 - box.y1 >= 0.45 * cap - 1e-6, `${place}: ${p.y - h / 2 - box.y1} px under a ${cap} px cap`);
  }
  // the old spot (no gap given) is unchanged for the four original effects
  const old = rainWmSpot('end', box, 7 * h, h, W, H, 0, 1);
  assert.ok(Math.abs(old.y - (box.y1 + 1.1 * h + h / 2)) < 1e-9);
});

test('background swap: every word (typography effects on whole words only), every line, or off', () => {
  // every word: a building effect swaps only when a new word starts, never on its syllable steps
  const word = planRain(LINES, S({ only: 'build' }));
  for (const sg of word.segs) {
    let prevN = -1;
    let prevLight: boolean | null = null;
    for (let t = sg.start; t < sg.until; t += 0.01) {
      const { n } = rainShownAt(sg, t);
      const l = rainLightAt(sg, S(), t);
      if (prevLight !== null && n === prevN) assert.equal(l, prevLight, `swapped inside a word at ${t.toFixed(2)}`);
      prevN = n;
      prevLight = l;
    }
  }
  // every line: one background per line, alternating
  const sl = S({ only: 'build', ...rainSwapPatch('line') });
  const line = planRain(LINES, sl);
  for (const sg of line.segs) {
    const seen = new Set<boolean>();
    for (let t = sg.start; t < sg.until; t += 0.02) seen.add(rainLightAt(sg, sl, t));
    assert.equal(seen.size, 1);
  }
  assert.notEqual(line.segs[0].light0, line.segs[1].light0);
  // off: the same background throughout, for every effect
  for (const e of RAIN_EFFECTS) {
    const so = S({ only: e, ...rainSwapPatch('off') });
    const seen = new Set<boolean>();
    for (const sg of planRain(LINES, so).segs) for (let t = sg.start; t < sg.until; t += 0.02) seen.add(rainLightAt(sg, so, t));
    assert.deepEqual([...seen], [so.startLight], e);
  }
  assert.deepEqual(rainSwapPatch('word'), { swapMode: 'word', flipWords: true });
  assert.deepEqual(rainSwapPatch('off'), { swapMode: 'off', flipWords: false });
});

test('settings migration v5 -> v6: sizes move with the new scale, hidden advanced values keep theirs', () => {
  const D = RAIN_LYRICS_V1_DEFAULTS;
  // an untouched v5 project: the old default size and outline weight move to the new defaults
  const a = rainLyricsV1Settings({ rainLyricsV1: { v: 5, bxSize: 4.6, bxStroke: 2.5, flipWords: true } as never });
  assert.equal(a.bxSize, D.bxSize);
  assert.equal(a.bxStroke, D.bxStroke);
  assert.equal(a.swapMode, 'word');
  // a v5 project with its own choices keeps them (the size in proportion to the new default)
  const own = { v: 5, bxSize: 3, bxStroke: 6, flipWords: false, bxTilt: -14, bxDim: 55, bxBand: 40, bxFadeSec: 0.7, bxMuted: 62, cloudScale: 150, warpOn: false, barTilt: 2, wWalk: 12, wBand: 0, textY: 44, maxWords: 5 };
  const b = rainLyricsV1Settings({ rainLyricsV1: own as never });
  assert.equal(b.bxSize, Math.round(((3 * D.bxSize) / 4.6) * 10) / 10);
  assert.equal(b.bxStroke, 6);
  assert.equal(b.swapMode, 'line', '"Swap colours on every word" off = every line');
  assert.equal(b.flipWords, false);
  for (const k of ['bxTilt', 'bxDim', 'bxBand', 'bxFadeSec', 'bxMuted', 'cloudScale', 'warpOn', 'barTilt', 'wWalk', 'wBand', 'textY', 'maxWords'] as const) assert.equal(b[k], own[k], k);
  // saved again as v6 nothing moves a second time
  const again = rainLyricsV1Settings({ rainLyricsV1: b as never });
  assert.deepEqual(again, b);
  assert.equal(again.v, 6);
  // a v6 save is read as is (no re-scaling of a size the user picked at 4.6)
  assert.equal(rainLyricsV1Settings({ rainLyricsV1: { v: 6, bxSize: 4.6 } as never }).bxSize, 4.6);
  // the Effects list's "Colour swap on every word" (flipWords) still switches it
  assert.equal(rainLyricsV1Settings({ rainLyricsV1: { ...b, flipWords: true } as never }).swapMode, 'word');
  assert.equal(rainLyricsV1Settings({ rainLyricsV1: { ...b, swapMode: 'off' } as never }).swapMode, 'off');
  assert.equal(rainLyricsV1Settings({ rainLyricsV1: { v: 6, swapMode: 'sideways' } as never }).swapMode, 'word');
  // size range
  assert.ok(D.bxSize >= RAIN_LYRICS_V1_SPEC.bxSize.min && D.bxSize <= RAIN_LYRICS_V1_SPEC.bxSize.max);
});

test('effect mix chips and How often steps', () => {
  const s = S();
  assert.equal(rainMixEffects(s).length, RAIN_EFFECTS.length, 'a new project has every effect in the mix');
  // tap a chip: out of the mix (weight 0), tap again: back at its default weight
  const off = { ...s, ...rainMixToggle(s, 'walk') } as RainLyricsV1Settings;
  assert.equal(off.wWalk, 0);
  assert.ok(!rainMixEffects(off).includes('walk'));
  const on = { ...off, ...rainMixToggle(off, 'walk') } as RainLyricsV1Settings;
  assert.equal(on.wWalk, RAIN_LYRICS_V1_DEFAULTS.wWalk);
  // the last effect in the mix cannot be taken out
  const only = S(Object.fromEntries(RAIN_WEIGHT_KEYS.map((k) => [k, k === 'wBuild' ? 35 : 0])) as Partial<RainLyricsV1Settings>);
  assert.deepEqual(rainMixEffects(only), ['build']);
  assert.equal(rainMixToggle(only, 'build'), null);
  // taking out the effect forced on every line puts the mix back to auto
  assert.equal(rainMixToggle(S({ only: 'band' }), 'band')?.only, 'auto');
  // every effect has a weight key
  for (const e of RAIN_EFFECTS) assert.ok(RAIN_WEIGHT_KEYS.includes(rainWeightKey(e)), e);
  for (const e of RAIN_BASIC_EFFECTS) assert.ok(rainWeightKey(e).startsWith('w'), e);
  // How often: three steps that round-trip; saved in-between weights show as the nearest step
  for (const k of ['rare', 'normal', 'often'] as const) assert.equal(rainOftenOf(RAIN_OFTEN_WEIGHT[k]), k);
  assert.equal(rainOftenOf(0), 'off');
  assert.equal(rainOftenOf(20), 'rare');
  assert.equal(rainOftenOf(30), 'normal');
  assert.equal(rainOftenOf(60), 'often');
  assert.equal(rainOftenOf(100), 'often');
  for (const k of RAIN_WEIGHT_KEYS) assert.notEqual(rainOftenOf(RAIN_LYRICS_V1_DEFAULTS[k]), 'off', k);
});
