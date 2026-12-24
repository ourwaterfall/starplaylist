import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  RAIN_EFFECTS,
  RAIN_LYRICS_V1_DEFAULTS,
  RAIN_PALETTES,
  planRain,
  rainBar,
  rainBigFit,
  rainCircleRadius,
  rainClusterBox,
  rainClusterFit,
  rainClusterOrigin,
  rainEntryScale,
  rainIsSmall,
  rainLayoutCluster,
  rainLightAt,
  rainLyricsV1FontLoads,
  rainLyricsV1Settings,
  rainOverlap,
  rainResetToReference,
  rainSegAt,
  rainShownAt,
  easeGlide,
  smooth01,
  smoothNoise1,
  rainBarAt,
  rainBigScale,
  rainWordSlide,
  type RainLyricsV1Settings,
} from './rainLyricsV1Style';
import { ANIMATION_STYLES } from '../data/presets';
import { familyCreator, familyOf } from '../data/styleLibrary';
import { isRemovedStyleId, presetDefaults } from './styleSettings';

const L = (ws: Array<[string, number]>, end: number): LyricLine => {
  const words = ws.map(([text, start], i) => ({ text, start, end: ws[i + 1]?.[1] ?? end }));
  return { id: `l${ws[0][1]}`, text: words.map((w) => w.text).join(' '), start: words[0].start, end, words } as unknown as LyricLine;
};
/** The reference clip (times measured frame by frame). */
const REF: LyricLine[] = [
  L([["that's", 0], ['the', 0.333], ['best', 0.6], ['part', 1.033]], 1.8),
  L([['baby,', 1.8], ['the', 2.033], ['trust', 2.3]], 2.967),
  L([['TRUST', 2.967], ['ME', 3.5]], 3.9),
  L([['I', 3.9], ['got', 4.167], ["nothin'", 4.433], ['for', 4.9], ['you', 5.167]], 5.433),
  L([['OTHER', 5.433], ['THAN', 5.8], ['LOVE', 6.067]], 6.6),
  L([['I', 6.933], ['can', 7.167], ['see', 7.333], ['it', 7.533]], 7.83),
];
const S = (p: Partial<RainLyricsV1Settings> = {}): RainLyricsV1Settings => ({ ...RAIN_LYRICS_V1_DEFAULTS, ...p });
/** Advance widths like Arial Narrow (0.42 em per character). */
const measure = (t: string, px: number) => Array.from(t).length * 0.42 * px;

test('settings: defaults fill a blank save, ranges clamp, broken values fall back', () => {
  assert.deepEqual(rainLyricsV1Settings({}), RAIN_LYRICS_V1_DEFAULTS);
  const s = rainLyricsV1Settings({ rainLyricsV1: { randomSize: 99, popFrom: 5, palette: 'x', dark: 'blue', bigFont: 'custom:Font', randomFont: 'comic', only: 'circle', barMin: 80, barMax: 20 } as never });
  assert.equal(s.randomSize, 35);
  assert.equal(s.popFrom, 40);
  assert.equal(s.palette, RAIN_LYRICS_V1_DEFAULTS.palette);
  assert.equal(s.dark, RAIN_LYRICS_V1_DEFAULTS.dark);
  assert.equal(s.bigFont, 'custom:Font');
  assert.equal(s.randomFont, 'narrow');
  assert.equal(s.only, 'circle');
  assert.ok(s.barMax >= s.barMin);
  assert.deepEqual(rainLyricsV1Settings(presetDefaults('rain-lyrics-v1')), RAIN_LYRICS_V1_DEFAULTS);
});

test('30+ palettes, unique ids, the first one is the reference grey cloud / black', () => {
  assert.ok(RAIN_PALETTES.length >= 30, String(RAIN_PALETTES.length));
  assert.equal(new Set(RAIN_PALETTES.map((p) => p.id)).size, RAIN_PALETTES.length);
  const ref = RAIN_PALETTES[0];
  assert.equal(ref.dark, '#000000');
  assert.equal(RAIN_LYRICS_V1_DEFAULTS.palette, ref.id);
  // the cloud mean sits near the measured 186 grey
  const mid = (parseInt(ref.cloudLo.slice(1, 3), 16) + parseInt(ref.cloudHi.slice(1, 3), 16)) / 2;
  assert.ok(Math.abs(mid - 194) < 12, String(mid));
});

test('the new style is not the removed rainlyrics-v1 (old saves on it still fall back)', () => {
  assert.ok(isRemovedStyleId('rainlyrics-v1'));
  assert.ok(!isRemovedStyleId('rain-lyrics-v1'));
  assert.ok(ANIMATION_STYLES.some((p) => p.id === 'rain-lyrics-v1'));
  assert.equal(familyOf('rain-lyrics-v1')?.id, 'rainlyrics');
  assert.equal(familyCreator('rain-lyrics-v1'), '@rainnlyricsss');
});

test('plan: deterministic, "only" forces an effect, the reference mix comes out for its seed', () => {
  assert.deepEqual(planRain(REF, S({ seed: 5 })), planRain(JSON.parse(JSON.stringify(REF)), S({ seed: 5 })));
  for (const e of RAIN_EFFECTS) for (const sg of planRain(REF, S({ only: e })).segs) assert.equal(sg.effect, e);
  // short lines lean to big words, long lines to random words / circle
  let bigShort = 0;
  for (let seed = 0; seed < 100; seed++) if (planRain(REF, S({ seed })).segs[2].effect === 'big') bigShort++;
  assert.ok(bigShort >= 40, String(bigShort));
});

test('colours: swap on every word; a big-word line cuts on its first word, other lines carry on', () => {
  const p = planRain(REF, S({ only: 'random' }));
  const seg = p.segs[0];
  assert.equal(rainLightAt(seg, S(), 0.1), true);
  assert.equal(rainLightAt(seg, S(), 0.4), false);
  // line 2 starts on the colour line 1 ended on (4 words: L D L D -> D)
  assert.equal(p.segs[1].light0, rainLightAt(seg, S(), 1.5));
  const pb = planRain(REF, S({ only: 'big' }));
  assert.notEqual(pb.segs[1].light0, rainLightAt(pb.segs[0], S(), 1.5));
  // per line when the word swap is off
  const pl = planRain(REF, S({ flipWords: false }));
  assert.equal(rainLightAt(pl.segs[0], S({ flipWords: false }), 0.1), rainLightAt(pl.segs[0], S({ flipWords: false }), 1.2));
  assert.notEqual(pl.segs[0].light0, pl.segs[1].light0);
});

test('timing: segments, word landings, pop / scale-down / circle growth', () => {
  const p = planRain(REF, S());
  assert.equal(rainSegAt(p, 0.2), 0);
  assert.equal(rainSegAt(p, 6.8), -1); // the gap before "I can see it"
  assert.equal(rainShownAt(p.segs[0], 0.62).n, 3);
  // pop: 78 % -> 100 % in 0.27 s, ease-out (more than half way after a third)
  assert.ok(Math.abs(rainEntryScale(0, 0.78, 0.27) - 0.78) < 1e-9);
  assert.ok(rainEntryScale(0.09, 0.78, 0.27) > 0.89);
  assert.equal(rainEntryScale(0.27, 0.78, 0.27), 1);
  assert.ok(rainEntryScale(0.06, 1.7, 0.12) < 1.7 && rainEntryScale(0.06, 1.7, 0.12) > 1);
  // circle (reference 4.07 -> 5.27 s: 0.21 H -> 0.89 H at an even ~0.57 H/s): grows every frame,
  // at the same speed whatever the words do
  const c = planRain(REF, S({ only: 'circle' })).segs[3];
  let prev = 0;
  const steps: number[] = [];
  for (let t = 3.9; t < 5.43; t += 1 / 30) {
    const r = rainCircleRadius(c, t, S());
    assert.ok(r > prev, `circle stood still at ${t}`);
    if (t > 4.2) steps.push(r - prev);
    prev = r;
  }
  assert.ok(Math.max(...steps) - Math.min(...steps) < 1e-6, 'even growth');
  assert.ok(Math.abs(rainCircleRadius(c, 5.1, S()) - 0.21 - 0.58 * (5.1 - 3.9 - 0.1)) < 0.01);
  const b = rainBar(c, 0, S());
  assert.ok(Math.abs(b.h - 0.85) < 1e-9 && Math.abs(b.deg) <= 1.5);
});

test('v2 motion: big words stretch in and keep growing, the bars glide, words slide in', () => {
  // pop: mostly taller (reference "IN": as wide, 0.46 -> 1 high in 0.3 s)
  const p0 = rainBigScale(0, true, false, S());
  assert.ok(Math.abs(p0.ky - 0.6) < 1e-9 && p0.kx > 0.88, JSON.stringify(p0));
  // scale-down: 2x -> ~1.14x after 2 frames at 30 fps -> 1 (plus the slow growth)
  assert.ok(Math.abs(rainBigScale(0, true, true, S()).kx - 2) < 1e-9);
  const sd = rainBigScale(0.067, true, true, S()).kx;
  assert.ok(sd > 1.15 && sd < 1.45, String(sd));
  // never a still frame while a word holds (2 s hold of "YOU" was frozen in the device export)
  let pk = rainBigScale(0.3, false, false, S()).ky;
  for (let d = 0.3 + 1 / 60; d < 2.5; d += 1 / 60) {
    const k = rainBigScale(d, false, false, S()).ky;
    assert.ok(k > pk, `still at ${d}`);
    pk = k;
  }
  assert.ok(pk < 1.12, String(pk));
  // bars: first word closes in from beyond the frame, every word glides (never a jump)
  const b = planRain(REF, S({ only: 'bars' })).segs[5];
  assert.ok(rainBarAt(b, 6.934, S()).h > 1.1);
  let ph = rainBarAt(b, 6.933, S()).h;
  for (let t = 6.934; t < 7.8; t += 0.001) {
    const h = rainBarAt(b, t, S()).h;
    assert.ok(Math.abs(h - ph) < 0.01, `bar jumped at ${t.toFixed(3)}`);
    ph = h;
  }
  assert.ok(Math.abs(rainBarAt(b, 7.15, S()).h - rainBar(b, 0, S()).h) < 0.01);
  // words slide in: from the left, a new row from below, settled after the slide time
  const cl = rainLayoutCluster(["that's", 'the', 'best', 'part'], 1280, 720, S(), 0, measure);
  const a = rainWordSlide(cl, 1, 0.333, 0.333, 1280, 720, S());
  assert.ok(Math.abs(a.dx + 0.035 * 1280) < 1e-6 && a.dy === 0);
  const row = cl.words.findIndex((w, i) => i > 0 && w.y !== cl.words[i - 1].y);
  if (row > 0) assert.ok(rainWordSlide(cl, row, 0, 0, 1280, 720, S()).dy > 30);
  assert.deepEqual(rainWordSlide(cl, 1, 0.333, 0.6, 1280, 720, S()), { dx: 0, dy: 0 });
  // v1 saves: glitch fields ignored, smear exit -> slide, old motion defaults move to v2's
  const old = rainLyricsV1Settings({ rainLyricsV1: { v: 1, slices: 100, circleTear: 100, randomExit: 'smear', circleGrow: 13, popFrom: 78, scaleDownSec: 0.12, randomSize: 25 } as never });
  assert.equal(old.randomExit, 'slide');
  assert.equal(old.circleGrow, 0);
  assert.equal(old.popFrom, RAIN_LYRICS_V1_DEFAULTS.popFrom);
  assert.equal(old.scaleDownSec, RAIN_LYRICS_V1_DEFAULTS.scaleDownSec);
  assert.equal(old.randomSize, 25);
  assert.ok(!('slices' in old) && !('circleTear' in old));
  assert.equal(old.fwOn, true);
});

test('random words: alternate big / small, never overlap, always inside the frame', () => {
  assert.equal(rainIsSmall('that', 0, S(), 1), false);
  assert.equal(rainIsSmall('the', 1, S(), 1), true);
  assert.equal(rainIsSmall('best', 2, S(), 1), false);
  const lines = [
    ["that's", 'the', 'best', 'part'],
    ['that', 'you', 'need', 'it', 'right', 'now'],
    ['supercalifragilistic', 'expialidocious', 'antidisestablishment', 'words', 'everywhere', 'tonight', 'forever'],
  ];
  for (const [W, H] of [
    [1280, 720],
    [720, 1280],
    [1080, 1080],
  ]) {
    for (const texts of lines) {
      for (let seed = 0; seed < 25; seed++) {
        const st = S({ seed, randomSize: 21 + (seed % 3) * 6 });
        let c = rainLayoutCluster(texts, W, H, st, seed, measure);
        const fit = rainClusterFit(c, W, H);
        if (fit < 1) c = rainLayoutCluster(texts, W, H, { ...st, randomSize: st.randomSize * fit }, seed, measure);
        for (let i = 0; i < c.words.length; i++) for (let j = i + 1; j < c.words.length; j++) assert.ok(!rainOverlap(c.words[i], c.words[j]), `${texts.join(' ')}: ${texts[i]} / ${texts[j]} overlap`);
        const seg = planRain([L(texts.map((t, i) => [t, i * 0.3] as [string, number]), texts.length * 0.3 + 1)], { ...st, only: 'random' }).segs[0];
        for (let t = 0; t < texts.length * 0.3 + 1; t += 0.1) {
          const o = rainClusterOrigin(seg, c, t, W, H, st);
          const bx = rainClusterBox(c, c.words.length);
          assert.ok(o.x + bx.x0 >= -1 && o.x + bx.x1 <= W + 1, `${W}x${H} ${texts[0]} x out at ${t}`);
          assert.ok(o.y + bx.y0 >= -1 && o.y + bx.y1 <= H + 1, `${W}x${H} ${texts[0]} y out at ${t}`);
        }
      }
    }
  }
});

test('random words glide smoothly (no jumps between frames)', () => {
  const st = S();
  const texts = ["that's", 'the', 'best', 'part'];
  const c = rainLayoutCluster(texts, 1280, 720, st, 0, measure);
  const seg = planRain([REF[0]], { ...st, only: 'random' }).segs[0];
  let prev = rainClusterOrigin(seg, c, 0, 1280, 720, st);
  for (let t = 1 / 60; t < 1.8; t += 1 / 60) {
    const o = rainClusterOrigin(seg, c, t, 1280, 720, st);
    assert.ok(Math.hypot(o.x - prev.x, o.y - prev.y) < 0.02 * 1280, `jump at ${t.toFixed(3)}`);
    prev = o;
  }
});

test('big words always fit their width; font loads; reset keeps the user content', () => {
  for (const adv of [0.5, 2, 4, 9]) {
    const f = rainBigFit(adv, 0.7, 1280, 720, S(), 1);
    assert.ok(adv * f.px * f.sx <= 0.72 * 1280 + 1e-6);
    assert.ok(0.7 * f.px <= 0.55 * 720 + 1e-6);
  }
  assert.ok(rainLyricsV1FontLoads({ animationStyle: 'rain-lyrics-v1' }).some((f) => f.includes('Bebas')));
  assert.deepEqual(rainLyricsV1FontLoads({ animationStyle: 'kenn-v1' }), []);
  const r = rainResetToReference(S({ wmText: '@me', randomSize: 30, smallFont: 'custom:Coolvetica Rg' }));
  assert.equal(r.wmText, '@me');
  assert.equal(r.randomSize, RAIN_LYRICS_V1_DEFAULTS.randomSize);
  assert.equal(r.smallFont, 'custom:Coolvetica Rg');
});

test('smooth motion: no snaps when words land faster than the glide, effects move on continuous noise', () => {
  // words 0.08 s apart (glides 0.2 / 0.45 s still running): circle and cluster carry on, never jump
  const fast = L([['a', 0], ['b', 0.08], ['c', 0.16], ['d', 0.24], ['e', 0.32]], 1.5);
  const st = S({ only: 'circle' });
  const c = planRain([fast], st).segs[0];
  let prevR = rainCircleRadius(c, 0, st);
  for (let t = 0.001; t < 1.4; t += 0.001) {
    const r = rainCircleRadius(c, t, st);
    // the steepest ease-out step is 3 x growth / glide per second; 1 ms of it is ~0.002 H
    assert.ok(Math.abs(r - prevR) < 0.004, `circle snapped at ${t.toFixed(3)}: ${prevR} -> ${r}`);
    prevR = r;
  }
  const sr = S({ only: 'random', randomFollow: 60 });
  const seg = planRain([fast], sr).segs[0];
  const cl = rainLayoutCluster(['a', 'b', 'c', 'd', 'e'], 1280, 720, sr, 0, measure);
  let prev = rainClusterOrigin(seg, cl, 0, 1280, 720, sr);
  for (let t = 0.001; t < 1.4; t += 0.001) {
    const o = rainClusterOrigin(seg, cl, t, 1280, 720, sr);
    assert.ok(Math.hypot(o.x - prev.x, o.y - prev.y) < 1.5, `cluster snapped at ${t.toFixed(3)}`);
    prev = o;
  }
  // eases: start / end at 0 / 1, glide starts and stops at rest
  assert.equal(easeGlide(0), 0);
  assert.equal(easeGlide(1), 1);
  assert.ok(easeGlide(0.01) < 0.002 && 1 - easeGlide(0.99) < 0.002);
  assert.equal(smooth01(-1), 0);
  assert.equal(smooth01(2), 1);
  // noise: bounded, continuous (no steps at whole x)
  let pn = smoothNoise1(7, 3, 0);
  for (let x = 0.001; x < 20; x += 0.001) {
    const v = smoothNoise1(7, 3, x);
    assert.ok(v >= -0.5 && v <= 0.5);
    assert.ok(Math.abs(v - pn) < 0.003, `noise stepped at ${x}`);
    pn = v;
  }
});
