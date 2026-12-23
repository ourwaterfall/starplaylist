import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { hexDeltaE } from './colorDedupe';
import { isRemovedStyleId, presetDefaults } from './styleSettings';
import {
  vibeySplitTwo,
  vibeyRowAt,
  vibeyItalicRowTilts,
  VIBEY_COMBOS,
  VIBEY_V1_DEFAULTS,
  VIBEY_V1_SPEC,
  buildVibeyPlan,
  vibeyBgLight,
  vibeyBigFit,
  vibeyColors,
  vibeyFadeAt,
  vibeyLineZoom,
  vibeyPickEffect,
  vibeyScriptZoomScale,
  vibeySegAt,
  vibeySlideOffset,
  vibeySlideProgress,
  vibeyStackRows,
  vibeyStackZoom,
  vibeyStarAt,
  vibeyStepCount,
  vibeyTypedFraction,
  vibeyTypedLetters,
  vibeyV1FontLoads,
  vibeyV1Settings,
  vibeyWordAt,
  vibeyWrapRows,
  vibeyFadeLayout,
  vibeyFontPxScale,
  vibeyIsShortWord,
  VIBEY_SWAP_EACH_WORD,
  type VibeyEffect,
} from './vibeyV1Style';

function timed(text: string, starts: number[], end: number): LyricLine {
  const parts = text.split(' ');
  const words = parts.map((w, i) => ({ text: w, start: starts[i], end: i + 1 < parts.length ? starts[i + 1] : end }));
  return { id: `l${starts[0]}`, text, start: starts[0], end, words } as unknown as LyricLine;
}

/** The reference clip's lyric, word starts from the frames where each word lands (30 fps). */
const REF: LyricLine[] = [
  timed('booty so big work lord', [3.167, 3.567, 4.067, 4.6, 5.0], 5.68),
  timed('have mercy works', [5.7, 6.0, 6.4], 6.62),
  timed('why i keep bossing like i do?', [6.633, 6.8, 6.9, 7.0, 7.467, 7.6, 7.8], 8.28),
  timed('why i keep flossing like i do?', [8.3, 8.533, 8.667, 8.8, 9.367, 9.467, 9.667], 10.18),
  timed('why i keep saucing like i do?', [10.2, 10.3, 10.467, 10.667, 11.133, 11.3, 11.533], 12.04),
  timed('why i keep costing like i do?', [12.067, 12.2, 12.3, 12.5, 13.0, 13.2, 13.4], 13.88),
  timed('all this a \u2013 up in my jeans', [13.9, 14.067, 14.333, 14.5, 14.75, 15.0, 15.2, 15.4], 15.78),
  timed("you can't get up in between", [15.8, 15.967, 16.2, 16.4, 16.667, 16.867], 17.54),
  timed('you tryna get a piece of me', [17.567, 17.733, 17.9, 18.2, 18.433, 18.733, 18.9], 19.34),
];

const S = (patch: Record<string, unknown> = {}) => vibeyV1Settings({ vibeyV1: patch } as never);

test('a fresh style id and settings field that never collide with the removed vibey lyrics', () => {
  assert.ok(!isRemovedStyleId('vibey-v1'));
  const d = presetDefaults('vibey-v1');
  assert.equal(d.animationStyle, 'vibey-v1');
  assert.ok(d.vibeyV1, 'nested settings live in style.vibeyV1');
  assert.ok(!('vibey' in d), 'never writes the removed style.vibey key');
});

test('settings fill in defaults and clamp broken values', () => {
  const s = S({ bigSize: 999, wBig: -4, combo: 'nope', scriptFont: 'evil"font', only: 'zzz', fadeRows: 9, seed: 1e9 });
  assert.equal(s.bigSize, VIBEY_V1_SPEC.bigSize.max);
  assert.equal(s.wBig, 0);
  assert.equal(s.combo, VIBEY_V1_DEFAULTS.combo);
  assert.equal(s.scriptFont, 'italianno');
  assert.equal(s.only, 'auto');
  assert.equal(s.fadeRows, 3);
  assert.equal(s.seed, 99999);
  assert.deepEqual(vibeyV1Settings(undefined), VIBEY_V1_DEFAULTS);
  assert.equal(S({ scriptFont: 'custom:My Hand' }).scriptFont, 'custom:My Hand');
});

test('25+ colour combos, combo #1 is the reference, no near-duplicates', () => {
  assert.ok(VIBEY_COMBOS.length >= 25, `${VIBEY_COMBOS.length} combos`);
  assert.equal(new Set(VIBEY_COMBOS.map((c) => c.id)).size, VIBEY_COMBOS.length);
  const ref = VIBEY_COMBOS[0];
  assert.equal(ref.dark, '#120E0A');
  assert.equal(ref.light, '#CAC6C2');
  assert.equal(ref.textOnDark, ref.light);
  assert.equal(ref.textOnLight, ref.dark);
  for (const c of VIBEY_COMBOS) {
    for (const k of ['dark', 'light', 'textOnDark', 'textOnLight', 'scriptOnDark', 'scriptOnLight', 'ghostOnDark', 'ghostOnLight'] as const) assert.match(c[k], /^#[0-9A-F]{6}$/, `${c.id}.${k}`);
    // readable: text and script stand off their background
    // the red reference (1000032824) is deliberately dim: text 92 on 22 and 23 on 96 (red channel)
    const tf = c.id === 'blood-black' ? 18 : 40;
    const sf = c.id === 'blood-black' ? 18 : 25;
    assert.ok(hexDeltaE(c.dark, c.textOnDark) > tf && hexDeltaE(c.light, c.textOnLight) > tf, `${c.id} text contrast`);
    assert.ok(hexDeltaE(c.dark, c.scriptOnDark) > sf && hexDeltaE(c.light, c.scriptOnLight) > sf, `${c.id} script contrast`);
  }
  for (let i = 0; i < VIBEY_COMBOS.length; i++) {
    for (let j = i + 1; j < VIBEY_COMBOS.length; j++) {
      const a = VIBEY_COMBOS[i];
      const b = VIBEY_COMBOS[j];
      const d = (hexDeltaE(a.dark, b.dark) + hexDeltaE(a.light, b.light) + hexDeltaE(a.scriptOnDark, b.scriptOnDark) + hexDeltaE(a.scriptOnLight, b.scriptOnLight)) / 4;
      assert.ok(d >= 9, `${a.id} ~ ${b.id} (mean dE ${d.toFixed(1)})`);
    }
  }
});

test('the script colour follows the chosen combo; custom colours are used for "custom"', () => {
  const a = vibeyColors(S({ combo: 'wine-blush' }));
  const b = vibeyColors(S({ combo: 'denim-powder' }));
  assert.notEqual(a.scriptOnDark, b.scriptOnDark);
  assert.equal(a.scriptOnDark, VIBEY_COMBOS.find((c) => c.id === 'wine-blush')!.scriptOnDark);
  const c = vibeyColors(S({ combo: 'custom', scriptOnDark: '#00FF00' }));
  assert.equal(c.scriptOnDark, '#00FF00');
});

test('plan is deterministic, covers every word, and the colours swap on every word', () => {
  // vibey v1's own effects only (the 2nd-video mix is covered in vibeyDirector.test.ts)
  const s = S({ refMix: 0 });
  const p1 = buildVibeyPlan(REF, s, 23);
  const p2 = buildVibeyPlan(REF, s, 23);
  assert.deepEqual(p1, p2);
  assert.equal(p1.segs.length, REF.length);
  // segments never overlap
  for (let i = 1; i < p1.segs.length; i++) assert.ok(p1.segs[i - 1].until <= p1.segs[i].start + 1e-9);
  // the background before the first word is dark (the star covers to it), the first word lands dark
  assert.equal(vibeyBgLight(p1, s, 1), false);
  assert.equal(vibeyBgLight(p1, s, 3.2), false);
  assert.equal(vibeyBgLight(p1, s, 3.6), true);
  // steps: each word once, a fade block once
  const fades = p1.segs.filter((g) => !VIBEY_SWAP_EACH_WORD.has(g.effect));
  const words = p1.segs.reduce((a, g) => a + g.words.length, 0);
  assert.equal(p1.steps.length, words - fades.reduce((a, g) => a + g.words.length - 1, 0));
  for (let i = 1; i < p1.steps.length; i++) assert.ok(p1.steps[i] - p1.steps[i - 1] >= 1 / 24 - 1e-9, 'two swaps never share a frame');
  assert.equal(vibeyStepCount(p1.steps, 0), 0);
  // intro runs until the first word
  assert.ok(Math.abs(p1.introEnd - 3.167) < 1e-6);
  assert.equal(buildVibeyPlan(REF, S({ intro: false }), 23).introEnd, 0);
});

test('effects vary like the reference: big words for short punchy lines, never the same twice in a row', () => {
  const s = S({ refMix: 0 });
  const lines: LyricLine[] = [];
  for (let i = 0; i < 60; i++) {
    const n = 1 + (i * 7) % 8;
    const words = Array.from({ length: n }, (_, k) => `w${k}`).join(' ');
    lines.push(timed(words, Array.from({ length: n }, (_, k) => i * 4 + k * 0.3), i * 4 + n * 0.3 + 0.2));
  }
  const plan = buildVibeyPlan(lines, s, 300);
  const seen = new Set<VibeyEffect>();
  for (let i = 0; i < plan.segs.length; i++) {
    seen.add(plan.segs[i].effect);
    if (i) assert.notEqual(plan.segs[i].effect, plan.segs[i - 1].effect, `line ${i}`);
    if (plan.segs[i].words.length >= 7) assert.notEqual(plan.segs[i].effect, 'script', 'long lines never all-script');
  }
  assert.equal(seen.size, 7, `all effects used: ${[...seen].join(',')}`);
  // short lines lean to big / script
  let shortBig = 0;
  let short = 0;
  for (const g of plan.segs) if (g.words.length <= 2) {
    short++;
    if (g.effect === 'big' || g.effect === 'script') shortBig++;
  }
  assert.ok(shortBig / short >= 0.5, `${shortBig}/${short}`);
  // weights: 0 = never, 'only' forces
  const noBig = buildVibeyPlan(lines, S({ wBig: 0 }), 300);
  assert.ok(noBig.segs.every((g) => g.effect !== 'big'));
  assert.ok(buildVibeyPlan(lines, S({ only: 'fade' }), 300).segs.every((g) => g.effect === 'fade'));
  // another seed gives another mix
  const other = buildVibeyPlan(lines, S({ seed: 4242, refMix: 0 }), 300);
  assert.notDeepEqual(other.segs.map((g) => g.effect), plan.segs.map((g) => g.effect));
  assert.equal(vibeyPickEffect(S({ only: 'stack' }), 0, 5, 0.3, null, null), 'stack');
});

test('the red-pass effects join the default mix (they count as 2nd-video effects for the slider)', () => {
  const lines: LyricLine[] = [];
  for (let i = 0; i < 60; i++) {
    const n = 1 + (i * 7) % 8;
    const words = Array.from({ length: n }, (_, k) => `w${k}`).join(' ');
    lines.push(timed(words, Array.from({ length: n }, (_, k) => i * 4 + k * 0.3), i * 4 + n * 0.3 + 0.2));
  }
  const red = ['words', 'walk', 'serif', 'redOutline', 'left', 'redStutter'];
  const used = new Set(buildVibeyPlan(lines, S({ refMix: 100 }), 300).segs.map((g) => g.effect));
  assert.ok(red.filter((e) => used.has(e as VibeyEffect)).length >= 3, [...used].join(','));
  assert.ok(buildVibeyPlan(lines, S({ refMix: 0 }), 300).segs.every((g) => !red.includes(g.effect)));
});


test('the first four big words slide in from left, top, right, bottom', () => {
  const plan = buildVibeyPlan(REF, S({ only: 'big', scriptInBig: 0 }), 23);
  const dirs = plan.segs.flatMap((g) => g.words).filter((w) => w.slide !== undefined).map((w) => w.slide);
  assert.deepEqual(dirs, [0, 1, 2, 3]);
  const gap = buildVibeyPlan([timed('a b', [1, 1.5], 2), timed('c d', [8, 8.5], 9)], S({ only: 'big', scriptInBig: 0, slideWords: 1, slideAfterGapSec: 3 }), 10);
  assert.deepEqual(gap.segs.flatMap((g) => g.words).map((w) => w.slide), [0, undefined, 1, undefined]);
});

test('slide: from fully off-screen to rest with a light ease-out (measured 0.23 / 0.46 / 0.60 / 0.77)', () => {
  assert.equal(vibeySlideProgress(0), 0);
  assert.equal(vibeySlideProgress(1), 1);
  const meas: Array<[number, number]> = [
    [0.139, 0.225],
    [0.416, 0.455],
    [0.555, 0.597],
    [0.694, 0.767],
  ];
  for (const [u, p] of meas) assert.ok(Math.abs(vibeySlideProgress(u) - p) < 0.07, `${u}: ${vibeySlideProgress(u)}`);
  let prev = -1;
  for (let u = 0; u <= 1; u += 0.01) {
    const p = vibeySlideProgress(u);
    assert.ok(p >= prev);
    prev = p;
  }
  for (const [W, H] of [[1920, 1080], [1080, 1920], [1080, 1080], [1440, 1080], [1080, 1350]]) {
    const box = { x0: W * 0.3, x1: W * 0.7, y0: H * 0.13, y1: H * 0.89 };
    const l = vibeySlideOffset(0, 0, box, W, H);
    assert.ok(box.x1 + l.dx <= 1e-6, 'left: starts off the left edge');
    const r = vibeySlideOffset(2, 0, box, W, H);
    assert.ok(box.x0 + r.dx >= W - 1e-6, 'right: starts off the right edge');
    const t = vibeySlideOffset(1, 0, box, W, H);
    assert.ok(box.y1 + t.dy <= 1e-6, 'top');
    const b = vibeySlideOffset(3, 0, box, W, H);
    assert.ok(box.y0 + b.dy >= H - 1e-6, 'bottom');
    for (const d of [0, 1, 2, 3] as const) assert.deepEqual(vibeySlideOffset(d, 1, box, W, H), { dx: d === 0 ? -0 : 0, dy: d === 1 ? -0 : 0 });
  }
});

test('script zoom-in: 4.3x down to 1x, ease-out (reference 2.30 / 1.80 / 1.35 / 1.23 / 1.07)', () => {
  assert.ok(Math.abs(vibeyScriptZoomScale(0, 4.3) - 4.3) < 1e-9);
  assert.equal(vibeyScriptZoomScale(1, 4.3), 1);
  const meas: Array<[number, number]> = [
    [4 / 9, 2.3],
    [5 / 9, 1.8],
    [6 / 9, 1.35],
    [7 / 9, 1.23],
    [8 / 9, 1.07],
  ];
  for (const [u, z] of meas) assert.ok(Math.abs(vibeyScriptZoomScale(u, 4.3) - z) < 0.35, `${u}: ${vibeyScriptZoomScale(u, 4.3)} vs ${z}`);
  // only the first script word right after a plain big word zooms (reference: LORD after WORK)
  const plan = buildVibeyPlan([timed('work lord', [4.6, 5.0], 5.6), timed('you tryna', [6, 6.3], 7)], S({ only: 'script' }), 8);
  assert.deepEqual(plan.segs.flatMap((g) => g.words).map((w) => Boolean(w.zoom)), [false, false, false, false]);
  const mixed = buildVibeyPlan([timed('so big', [1, 1.4], 1.8)], S({ only: 'big', scriptInBig: 100 }), 3);
  assert.ok(mixed.segs[0].words.every((w) => w.script));
});

test('typed / italic line zoom matches the reference curve (1.23 / 1.34 / 1.37 at 0.27 / 0.67 / 0.9 s)', () => {
  assert.equal(vibeyLineZoom(0), 1);
  assert.ok(Math.abs(vibeyLineZoom(0.267) - 1.231) < 0.02);
  assert.ok(Math.abs(vibeyLineZoom(0.667) - 1.343) < 0.02);
  assert.ok(Math.abs(vibeyLineZoom(0.9) - 1.366) < 0.02);
  // smooth (no jumps frame to frame) and bounded on long holds
  for (let t = 0; t < 10; t += 1 / 60) assert.ok(vibeyLineZoom(t + 1 / 60) - vibeyLineZoom(t) < 0.03);
  assert.ok(vibeyLineZoom(60) < 1.7);
  assert.equal(vibeyLineZoom(5, 0), 1);
});

test('stack grows ~60 % per second, then eases to a stop with no kink', () => {
  assert.ok(Math.abs(vibeyStackZoom(1) - 1.6) < 1e-9);
  assert.ok(Math.abs(vibeyStackZoom(1.63) - 1.978) < 0.01);
  const d1 = (vibeyStackZoom(1.8) - vibeyStackZoom(1.8 - 1e-4)) / 1e-4;
  const d2 = (vibeyStackZoom(1.8 + 1e-4) - vibeyStackZoom(1.8)) / 1e-4;
  assert.ok(Math.abs(d1 - d2) < 0.01, 'continuous speed');
  assert.ok(vibeyStackZoom(100) < 2.5);
});

test('stack rows follow the reference: why i / keep / bossing / like / i do?', () => {
  const w = 'why i keep bossing like i do?'.split(' ');
  assert.deepEqual(vibeyStackRows(w).map((r) => r.map((i) => w[i]).join(' ')), ['why i', 'keep', 'bossing', 'like', 'i do?']);
});

test('word fade: 0.22 s from transparent and blurred to solid and sharp', () => {
  assert.equal(vibeyFadeAt(0).alpha, 0);
  assert.equal(vibeyFadeAt(0).blur, 1);
  assert.equal(vibeyFadeAt(1).alpha, 1);
  assert.equal(vibeyFadeAt(0.6).blur, 0);
  let prev = -1;
  for (let u = 0; u <= 1.001; u += 0.05) {
    const a = vibeyFadeAt(u).alpha;
    assert.ok(a >= prev);
    prev = a;
  }
});

test('star intro: grows from the centre and covers the frame by the first word (483 px at 1.43 s, 720p)', () => {
  const r = vibeyStarAt(1.433, 3.15, 960, 720).r;
  assert.ok(Math.abs(r - 483) / 483 < 0.06, String(r));
  assert.equal(vibeyStarAt(0, 3.15, 960, 720).r, 0);
  assert.ok(vibeyStarAt(3.12, 3.15, 960, 720).covered);
  for (const [W, H] of [[1920, 1080], [1080, 1920], [1080, 1080], [1440, 1080], [1080, 1350]]) assert.ok(vibeyStarAt(2.0 * 0.985, 2.0, W, H).covered, `${W}x${H}`);
  // turns clockwise, slowing down
  const a = vibeyStarAt(0.5, 3.15, 960, 720).rot;
  const b = vibeyStarAt(1.0, 3.15, 960, 720).rot;
  const c = vibeyStarAt(1.5, 3.15, 960, 720).rot;
  assert.ok(b > a && c > b && c - b < b - a);
});

test('big words fit every aspect ratio', () => {
  const s = S();
  for (const [W, H] of [[1920, 1080], [1080, 1920], [1080, 1080], [1440, 1080], [1080, 1350]]) {
    for (const natW of [0.6, 1.2, 2.5, 4.5]) {
      const f = vibeyBigFit(natW, W, H, s);
      assert.ok(natW * f.cap * f.sx <= W * 0.94 + 1e-6, `${W}x${H} ${natW}`);
      assert.ok(f.cap <= (H * s.bigSize) / 100 + 1e-6);
      assert.ok(f.sx >= (s.bigWidth / 100) * 0.85 - 1e-9);
    }
  }
  // the reference "WORK" at 720p: ink 542 px tall (cap 73 % + Bebas' overshoot), 657 px wide
  const work = vibeyBigFit(2.534, 960, 720, s);
  assert.ok(Math.abs(work.cap - 525.6) < 1);
  assert.ok(Math.abs(2.534 * work.cap * work.sx - 657) < 15, 'WORK ~657 px wide like the reference');
});

test('fade rows wrap into at most 3 rows inside the width', () => {
  // the reference block: all this / a - up in / my jeans (never a row ending on "a")
  const ref = ['all', 'this', 'a', '\u2013', 'up', 'in', 'my', 'jeans'];
  const rw = [129, 217, 37, 30, 112, 60, 110, 233];
  const short = ref.map((w) => w.length === 1 && /\p{L}/u.test(w));
  const r3 = vibeyWrapRows(rw, 50, 531, 3, short)!;
  assert.deepEqual(r3.map((r) => r.map((i) => ref[i]).join(' ')), ['all this', 'a \u2013 up in', 'my jeans']);
  const widths = [120, 210, 60, 40, 90, 80, 100, 200];
  const rows = vibeyWrapRows(widths, 40, 500, 3)!;
  assert.ok(rows.length <= 3);
  assert.deepEqual(rows.flat(), widths.map((_, i) => i));
  for (const r of rows) assert.ok(r.reduce((a, i, j) => a + widths[i] + (j ? 40 : 0), 0) <= 500);
  assert.equal(vibeyWrapRows([600], 10, 500, 3), null);
  assert.equal(vibeyWrapRows([300, 300, 300, 300], 10, 500, 3), null);
});

test('typing: letters appear one by one and the whole word is in well before it ends', () => {
  const w = { text: 'mercy', start: 1, end: 1.5 };
  assert.equal(vibeyTypedLetters(w, 0.99, 36), 0);
  assert.equal(vibeyTypedLetters(w, 1, 36), 1);
  let prev = 0;
  for (let t = 1; t < 1.5; t += 0.005) {
    const n = vibeyTypedLetters(w, t, 36);
    assert.ok(n >= prev && n <= 5);
    prev = n;
  }
  assert.equal(vibeyTypedLetters(w, 1 + 5 / 36, 36), 5);
  assert.equal(vibeyTypedFraction(w, 2, 36), 1);
  // a short word still finishes within 70 % of its time
  assert.equal(vibeyTypedLetters({ text: 'between', start: 0, end: 0.1 }, 0.071, 10), 7);
});

test('the segment and word on screen at a time', () => {
  const plan = buildVibeyPlan(REF, S({ only: 'single' }), 23);
  assert.equal(vibeySegAt(plan, 1), -1);
  const i = vibeySegAt(plan, 3.6);
  assert.equal(i, 0);
  assert.equal(plan.segs[0].words[vibeyWordAt(plan.segs[0], 3.6)].text, 'so');
  assert.equal(vibeySegAt(plan, 400), -1);
});

test('the size unit: the short side, but 3/4 of the height in portrait', async () => {
  const { vibeyFontPxScale } = await import('./vibeyV1Style');
  assert.equal(vibeyFontPxScale(1920, 1080), 1080);
  assert.equal(vibeyFontPxScale(960, 720), 720);
  assert.equal(vibeyFontPxScale(1080, 1080), 1080);
  assert.equal(vibeyFontPxScale(1080, 1350), 1080);
  assert.equal(vibeyFontPxScale(1080, 1920), 1440);
});

test('font loads: the bundled faces, plus an uploaded script face', () => {
  assert.deepEqual(vibeyV1FontLoads({ animationStyle: 'kenn-v1' }), []);
  const l = vibeyV1FontLoads({ animationStyle: 'vibey-v1', vibeyV1: { scriptFont: 'custom:My Hand' } });
  assert.ok(l.some((f) => f.includes('OPB Bebas Neue')) && l.some((f) => f.includes('VibeyV1 Fade')) && l.some((f) => f.includes('"My Hand"')));
});

test('fade layout: no row ends on "a" at 4:3 or in a portrait frame (Fraunces widths)', () => {
  // Fraunces Soft Bold widths in em (measured in Chromium at 100 px, tracking 0.035 em), space + word gap
  const ref = ['all', 'this', 'a', '\u2013', 'up', 'in', 'my', 'jeans'];
  const wEm = [1.265, 1.92, 0.575, 0.555, 1.27, 0.99, 1.53, 2.605];
  const spaceEm = 0.19 + 0.2;
  const short = ref.map(vibeyIsShortWord);
  assert.deepEqual(short, [false, false, true, false, false, false, false, false]);
  const text = (rows: number[][]) => rows.map((r) => r.map((i) => ref[i]).join(' '));
  for (const [W, H] of [[960, 720], [1440, 1080], [720, 1280], [1080, 1920], [1080, 1350], [1080, 1080], [1920, 1080]]) {
    const S = vibeyFontPxScale(W, H);
    const em0 = 0.154 * S;
    const { em, rows } = vibeyFadeLayout(wEm, spaceEm, W, em0, 3, short);
    const label = `${W}x${H}`;
    assert.ok(rows.length <= 3, label);
    assert.deepEqual(rows.flat(), ref.map((_, i) => i), label);
    for (const r of rows.slice(0, -1)) assert.ok(!short[r[r.length - 1]], `${label}: ${text(rows).join(' / ')}`);
    const maxW = Math.min(0.86 * W, 4.8 * em);
    for (const r of rows) assert.ok(r.reduce((a, i, j) => a + wEm[i] * em + (j ? spaceEm * em : 0), 0) <= maxW + 1e-6, label);
    assert.deepEqual(text(rows), ['all this', 'a \u2013 up in', 'my jeans'], label);
    assert.ok(em >= em0 * 0.6, `${label}: not shrunk to a sliver`);
  }
  // nothing short: same as the plain wrap
  const plain = vibeyFadeLayout([1, 1, 1], 0.4, 960, 110, 3, [false, false, false]);
  assert.equal(plain.em, 110);
  assert.deepEqual(plain.rows, [[0, 1, 2]]);
  // a short word that cannot avoid the row end at any sane size still lays out (last resort)
  const forced = vibeyFadeLayout([4, 0.5, 4], 0.4, 960, 110, 3, [false, true, false]);
  assert.equal(forced.rows.flat().length, 3);
});

test('fade layout: a line longer than 3 reference rows (1000033474) stays readable at every aspect', () => {
  // "i'm covering my ears like": Fraunces Soft Bold widths in em (tracking 0.035 em), space + word gap.
  // 15.6 em does not fit 3 rows of the reference 4.8 em wrap at any size, which used to fall back to
  // one row shrunk 0.92^24 (~13 % of the size): a tiny sliver of text.
  const wEm = [1.517, 4.322, 1.532, 2.12, 1.856];
  const spaceEm = 0.194 + 0.2;
  for (const [W, H] of [[960, 720], [1920, 1080], [1080, 1080], [1080, 1920], [1080, 1350]]) {
    const S = vibeyFontPxScale(W, H);
    const em0 = 0.154 * S;
    const { em, rows } = vibeyFadeLayout(wEm, spaceEm, W, em0, 3);
    const label = `${W}x${H}`;
    assert.ok(em >= em0 * 0.6, `${label}: em ${em.toFixed(1)} of ${em0.toFixed(1)}`);
    assert.ok(rows.length >= 2 && rows.length <= 3, label);
    assert.deepEqual(rows.flat(), [0, 1, 2, 3, 4], label);
    for (const r of rows) assert.ok(r.reduce((a, i, j) => a + wEm[i] * em + (j ? spaceEm * em : 0), 0) <= 0.86 * W + 1e-6, label);
  }
  // a 7-word line fits too (wider wrap), and one row of fade text is never the outcome at 4:3
  const seven = [2.051, 4.056, 3.019, 2.317, 4.098, 2.709, 1.816];
  const r7 = vibeyFadeLayout(seven, 0.394, 960, 0.154 * 720, 3);
  assert.ok(r7.rows.length === 3 && r7.em >= 0.154 * 720 * 0.5, `7 words: ${r7.em}`);
  // even 1 row max: fits the frame instead of a sliver
  const one = vibeyFadeLayout(wEm, spaceEm, 960, 0.154 * 720, 1);
  assert.equal(one.rows.length, 1);
  assert.ok(one.em > 0.154 * 720 * 0.3);
});

test('fade layout: wider wraps and the readable minimum work together (main x #153)', () => {
  const wEm = [1.517, 4.322, 1.532, 2.12, 1.856];
  const spaceEm = 0.394;
  for (const [W, H] of [[960, 720], [1080, 1920]]) {
    const S = vibeyFontPxScale(W, H);
    const em0 = 0.154 * S;
    const minEm = em0 * 0.55;
    const { em, rows } = vibeyFadeLayout(wEm, spaceEm, W, em0, 3, [], minEm);
    assert.ok(em >= minEm - 1e-9, `${W}x${H}: em ${em} below the readable minimum ${minEm}`);
    assert.deepEqual(rows.flat(), [0, 1, 2, 3, 4]);
  }
  // nothing fits 1 row at the minimum: main's fallback adds rows instead of going below it
  const tight = vibeyFadeLayout([6, 6, 6, 6], 0.4, 400, 100, 1, [], 60);
  assert.ok(tight.em >= 60 - 1e-9);
  assert.ok(tight.rows.length > 1);
});

test('italic / typed lines: one row at a time, split in two balanced rows, evx tilt alternates', () => {
  // "new messiah 'cause / your theories catch fire" (1000033476)
  const w = [2.0, 4.0, 3.0, 2.3, 4.1, 2.7, 1.8];
  assert.deepEqual(vibeySplitTwo(w, 0.3), [[0, 1, 2], [3, 4, 5, 6]]);
  // never ends the first row on a one-letter word when another split exists
  assert.deepEqual(vibeySplitTwo([1, 1, 0.4, 1], 0.3, [false, false, true, false]), [[0, 1], [2, 3]]);
  assert.deepEqual(vibeySplitTwo([2], 0.3), [[0]]);
  assert.equal(vibeyRowAt([1, 2, 3], 0.5), -1);
  assert.equal(vibeyRowAt([1, 2, 3], 2), 1);
  assert.equal(vibeyRowAt([1, 2, 3], 9), 2);
  // rows: flat, tilted, flat; one-row lines alternate between italic lines
  assert.deepEqual([0, 1, 2].map((r) => vibeyItalicRowTilts(r, 3, 0)), [false, true, false]);
  assert.deepEqual([0, 1, 2, 3].map((a) => vibeyItalicRowTilts(0, 1, a)), [false, true, false, true]);
  // the plan numbers italic segments in order
  const lines: LyricLine[] = [0, 1, 2].map((i) => ({ id: `l${i}`, text: 'one two three four', start: i * 3, end: i * 3 + 2 } as LyricLine));
  const plan = buildVibeyPlan(lines, { ...VIBEY_V1_DEFAULTS, director: 'custom', only: 'italic' });
  assert.deepEqual(plan.segs.map((sg) => sg.alt), [0, 1, 2]);
});

test('settings: one row at a time and the italic evx tilt default on, old saves get them, both clamp', () => {
  assert.equal(vibeyV1Settings({ vibeyV1: {} as never }).oneRow, true);
  assert.equal(vibeyV1Settings({ vibeyV1: { v: 1, italicSize: 120 } as never }).italicTilt, 100);
  assert.equal(vibeyV1Settings({ vibeyV1: { oneRow: false, italicTilt: 999 } as never }).oneRow, false);
  assert.equal(vibeyV1Settings({ vibeyV1: { italicTilt: 999 } as never }).italicTilt, 200);
  assert.equal(vibeyV1Settings({ vibeyV1: { italicTilt: -5 } as never }).italicTilt, 0);
});
