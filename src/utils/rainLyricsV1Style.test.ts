import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  RAIN_EFFECTS,
  RAIN_LYRICS_V1_DEFAULTS,
  RAIN_PALETTES,
  rainBandColors,
  rainColors,
  rainContrast,
  planRain,
  rainBarHeight,
  rainBarTarget,
  rainBarTilt,
  rainBigEntry,
  rainBigFit,
  rainCircleRadius,
  rainClusterBox,
  rainClusterFit,
  rainClusterOrigin,
  rainDissolveAt,
  rainEntryScale,
  rainExitZoom,
  rainCutProgress,
  rainCutRadius,
  rainGiantWord,
  rainIsSmall,
  rainLayoutCluster,
  rainLightAt,
  rainLyricsV1FontLoads,
  rainLyricsV1Settings,
  rainOverlap,
  rainResetToReference,
  rainSegAt,
  rainShownAt,
  rainSplitParts,
  rainStackRows,
  easeGlide,
  smooth01,
  smoothNoise1,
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
  assert.equal(s.popFrom, 20);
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

test('timing: segments, word landings, entries, circle growth', () => {
  const p = planRain(REF, S());
  assert.equal(rainSegAt(p, 0.2), 0);
  assert.equal(rainSegAt(p, 6.8), -1); // the gap before "I can see it"
  assert.equal(rainShownAt(p.segs[0], 0.62).n, 3);
  // entries ease out with power 6 (long, settling): start at `from`, done at `sec`
  assert.ok(Math.abs(rainEntryScale(0, 0.5, 0.75) - 0.5) < 1e-9);
  assert.equal(rainEntryScale(0.75, 0.5, 0.75), 1);
  assert.ok(rainEntryScale(0.06, 1.26, 0.55) < 1.26 && rainEntryScale(0.06, 1.26, 0.55) > 1);
  // circle: grows on every frame, never shrinking
  const c = planRain(REF, S({ only: 'circle' })).segs[3];
  let prev = 0;
  for (let t = 3.9; t < 5.43; t += 1 / 30) {
    const r = rainCircleRadius(c, t, S(), 1280, 720);
    assert.ok(r >= prev - 1e-9, `circle shrank at ${t}`);
    prev = r;
  }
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
    assert.ok(adv * f.px * f.sx <= (RAIN_LYRICS_V1_DEFAULTS.bigWidth / 100) * 1280 + 1e-6);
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
  let prevR = rainCircleRadius(c, 0, st, 1280, 720);
  for (let t = 0.001; t < 1.4; t += 0.001) {
    const r = rainCircleRadius(c, t, st, 1280, 720);
    // ~1 px per ms at most (it covers the frame in ~1.5 s)
    assert.ok(Math.abs(r - prevR) < 2, `circle snapped at ${t.toFixed(3)}: ${prevR} -> ${r}`);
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

// ---- v2 (2026-12-24): motion measured on the reference frame by frame, no glitch, syllables -----------

/** Reference frame-by-frame measurements at 640 x 360 (work/review18/rain1/ref_meas.json). */
const REF_TRUST_W = [183, 319, 362, 389, 408, 424, 434, 443, 449, 455, 461, 466, 467, 469];
const REF_OTHER_W = [632, 587, 561, 547, 535, 527, 522, 519, 517, 515];
const REF_IN_H = [95, 125, 146, 160, 172, 182, 189, 195, 202, 208];
const REF_CIRCLE1_D = [124, 140, 156, 171, 187, 202, 218, 233, 248, 262, 276, 290, 305, 319, 333, 347, 362, 376, 389, 404, 418, 430, 444, 458, 471, 485, 498, 511, 523, 536, 548, 561, 573, 584, 596, 610, 620, 634];

test('v2 entries follow the reference curves (pop, scale-down, stretch) within a few %', () => {
  const s = S();
  // the reference's word landed ~1 frame before its first visible frame: compare frame k with dt = k / 30 + 1 / 30
  const err = (ref: number[], f: (dt: number) => number) => {
    const end = ref[ref.length - 1];
    let worst = 0;
    for (let k = 1; k < ref.length; k++) worst = Math.max(worst, Math.abs(f(k / 30 + 1 / 30) - ref[k] / end));
    return worst;
  };
  const seg = (entry: 'pop' | 'scaleDown' | 'stretch') => ({ ...planRain([REF[2]], S({ only: 'big' })).segs[0], entry });
  assert.ok(err(REF_TRUST_W, (dt) => rainBigEntry(seg('pop'), 0, dt, s).sx) < 0.05, 'pop');
  assert.ok(err(REF_OTHER_W, (dt) => rainBigEntry(seg('scaleDown'), 0, dt, s).sx) < 0.05, 'scale-down');
  assert.ok(err(REF_IN_H, (dt) => rainBigEntry(seg('stretch'), 0, dt, s).sy) < 0.06, 'stretch');
  // stretch keeps the width; the other words of a line cut in at full size
  assert.equal(rainBigEntry(seg('stretch'), 0, 0.1, s).sx, 1);
  assert.deepEqual(rainBigEntry(seg('pop'), 1, 0, s), { sx: 1, sy: 1 });
  // and it is still growing 0.3 s in (the old 0.27 s pop stood still after 8 frames)
  assert.ok(rainBigEntry(seg('pop'), 0, 0.3, s).sx < 0.995 && rainBigEntry(seg('pop'), 0, 0.3, s).sx > 0.96);
});

test('v2 plan: entries by the line before (pop after random, stretch after bars, scale-down after the circle)', () => {
  const force = ['random', 'random', 'big', 'circle', 'big', 'bars'] as const;
  const lines = [...REF, L([['IN', 7.733], ['YOUR', 8.067], ['EYES', 8.367]], 8.85)];
  const p = planRain(lines, S(), [...force, 'big']);
  assert.equal(p.segs[2].entry, 'pop');
  assert.equal(p.segs[4].entry, 'scaleDown');
  assert.equal(p.segs[6].entry, 'stretch');
  // switched off: the next one that is on
  assert.equal(planRain(lines, S({ scaleDownOn: false }), [...force, 'big']).segs[4].entry, 'pop');
  // reference colours: TRUST cuts to black after "trust" on the cloud; OTHER (after the circle) stays
  // on the background colour; after the gap the bars come in on the cloud
  assert.equal(p.segs[2].light0, !rainLightAt(p.segs[1], S(), p.segs[1].until - 1e-3));
  assert.equal(p.segs[4].light0, rainLightAt(p.segs[3], S(), p.segs[3].until - 1e-3));
  assert.equal(p.segs[5].light0, true);
});

test('v2 circle grows every frame like the reference (not per word), covering the frame at the line end', () => {
  const st = S();
  const W = 640;
  const H = 360;
  const c = planRain(REF, S({ only: 'circle' })).segs[3];
  const t0 = c.start;
  let worst = 0;
  REF_CIRCLE1_D.forEach((d, k) => {
    const r = rainCircleRadius(c, t0 + (k + 2) / 30, st, W, H);
    worst = Math.max(worst, Math.abs(2 * r - d) / d);
  });
  assert.ok(worst < 0.12, `circle off the reference by ${(worst * 100).toFixed(1)} %`);
  // no step at the word times: growth per frame stays even through every word
  const steps: number[] = [];
  for (let t = c.start + 0.05; t < c.until - 0.05; t += 1 / 60) steps.push(rainCircleRadius(c, t + 1 / 60, st, W, H) - rainCircleRadius(c, t, st, W, H));
  assert.ok(Math.max(...steps) / Math.min(...steps) < 1.5, 'circle growth is not even');
  assert.ok(rainCircleRadius(c, c.until, st, W, H) >= 0.9 * Math.hypot(W / 2, H / 2));
});

test('v2 bars: come in covering the frame, ease to each word height (never snap), thin last word, slow tilt', () => {
  const st = S();
  const b = planRain(REF, S({ only: 'bars' })).segs[5];
  assert.ok(Math.abs(rainBarHeight(b, b.start, st) - 1.0) < 1e-9);
  assert.equal(rainBarTarget(b, 0, st), st.barMax / 100);
  assert.ok(rainBarTarget(b, 1, st) < rainBarTarget(b, 2, st));
  assert.ok(rainBarTarget(b, 3, st) < st.barMin / 100);
  // reference top edge at 360 p: 11, 27, 39, 48, 56, 61, 65 (first word), i.e. height 0.94 -> 0.64 H
  const ref = [11, 27, 39, 48, 56, 61, 65].map((y) => 1 - (2 * y) / 360);
  ref.forEach((h, k) => {
    if (k === 0) return;
    assert.ok(Math.abs(rainBarHeight(b, b.start + k / 30 + 1 / 60, st) - h) < 0.06, `bar frame ${k}`);
  });
  let prev = rainBarHeight(b, b.start, st);
  let prevT = rainBarTilt(b, b.start, st);
  for (let t = b.start; t < b.until; t += 1 / 120) {
    const h = rainBarHeight(b, t, st);
    const d = rainBarTilt(b, t, st);
    // the reference band moves up to ~0.09 H per 30 fps frame (~0.022 per 1/120 s); a snap would be the whole step
    assert.ok(Math.abs(h - prev) < 0.03, `band snapped at ${t}`);
    assert.ok(Math.abs(d - prevT) < 0.05 && Math.abs(d) <= st.barTilt + 1e-9);
    prev = h;
    prevT = d;
  }
});

test('v2 random words: two rows, slide right ~0.04 W over the line, accelerating zoom exit', () => {
  const st = S();
  const c = rainLayoutCluster(["that's", 'the', 'best', 'part'], 1280, 720, st, 0, measure);
  const rows = new Set(c.words.map((w) => w.y));
  assert.equal(rows.size, 2);
  assert.equal(c.words[2].y, c.words[3].y);
  const seg = planRain([REF[0]], S({ only: 'random' })).segs[0];
  const a = rainClusterOrigin(seg, c, seg.start, 1280, 720, st);
  const z = rainClusterOrigin(seg, c, seg.until, 1280, 720, st);
  assert.ok(z.x - a.x > 0.03 * 1280 && z.x - a.x < 0.06 * 1280, String(z.x - a.x));
  // exit: (exitZoom)^(u^2): ~1.76x 0.3 s in (reference), solid when the next line follows
  const joined = { ...seg, until: 2, joined: true, exit: 'zoom' as const };
  const z03 = rainExitZoom(joined, 2 - 0.5 + 0.3, st);
  assert.ok(Math.abs(z03.zoom - 1.78) < 0.2, String(z03.zoom));
  assert.equal(z03.alpha, 1);
  assert.ok(rainExitZoom({ ...joined, joined: false }, 1.99, st).alpha < 0.1);
});

test('v2 dissolves: big words and bars fade into the next scene, the others cut', () => {
  const lines = [...REF];
  const p = planRain(lines, S(), ['random', 'random', 'big', 'circle', 'big', 'bars']);
  const big = p.segs[2];
  const d0 = rainDissolveAt(p, big.until + 0.01, S());
  assert.ok(d0 && d0.seg === big && d0.alpha > 0.9 && d0.zoom > 1);
  const d1 = rainDissolveAt(p, big.until + 0.29, S());
  assert.ok(d1 && d1.alpha < 0.05);
  assert.equal(rainDissolveAt(p, big.until + 0.31, S()), null);
  assert.equal(rainDissolveAt(p, p.segs[1].until + 0.01, S()), null); // random: cut
  const bars = p.segs[5];
  const pre = rainDissolveAt(p, bars.until - 0.1, S());
  assert.ok(pre && pre.seg === bars && pre.alpha < 1 && pre.tScene < bars.until);
});

test('v2 syllables: the word shows in steps ("ba" -> "baby,"), the background swaps on every step, big words whole', () => {
  const st = S();
  const line = L([['baby,', 1.65], ['the', 2.033], ['trust', 2.3]], 2.967);
  const seg = planRain([line], S({ only: 'random' })).segs[0];
  assert.deepEqual(seg.words[0].parts, ['ba', 'baby,']);
  const t2 = seg.words[0].partStarts![1];
  assert.ok(t2 > 1.7 && t2 < 2.0, String(t2));
  assert.equal(rainShownAt(seg, 1.7).part, 'ba');
  assert.equal(rainShownAt(seg, t2 + 0.01).part, 'baby,');
  assert.notEqual(rainLightAt(seg, st, 1.7), rainLightAt(seg, st, t2 + 0.01));
  const big = planRain([L([['OTHER', 5.45], ['THAN', 5.8]], 6)], S({ only: 'big' })).segs[0];
  assert.deepEqual(big.words[0].parts, ['OTHER']);
});

test('v2 settings: old v1 saves lose the glitch and take the measured motion, user changes stay', () => {
  const old = rainLyricsV1Settings({
    rainLyricsV1: { v: 1, popFrom: 78, popSec: 0.27, circleStart: 24, barTilt: 2.5, bigFont: 'bebas', randomExit: 'smear', slices: 100, circleTear: 100, cloudScale: 100 } as never,
  });
  assert.equal(old.popFrom, RAIN_LYRICS_V1_DEFAULTS.popFrom);
  assert.equal(old.popSec, RAIN_LYRICS_V1_DEFAULTS.popSec);
  assert.equal(old.circleStart, RAIN_LYRICS_V1_DEFAULTS.circleStart);
  assert.equal(old.cloudScale, RAIN_LYRICS_V1_DEFAULTS.cloudScale);
  assert.equal(old.barTilt, 2.5); // changed by the user: kept
  assert.equal(old.bigFont, 'anton');
  assert.equal(old.randomExit, 'auto');
  assert.equal(old.v, 4);
  assert.ok(!('slices' in old) && !('circleTear' in old));
  // a v2 save keeps Bebas when picked
  assert.equal(rainLyricsV1Settings({ rainLyricsV1: { v: 2, bigFont: 'bebas' } as never }).bigFont, 'bebas');
  assert.equal(RAIN_LYRICS_V1_DEFAULTS.warpOn, true);
});

/** The palette ids before the 2026-12-24 colour pass (saves may hold any of them). */
const OLD_RAIN_PALETTES = ["storm", "paper", "fog-blue", "rose", "sage", "lilac", "sand", "mint", "peach", "ice", "ash", "bone", "butter", "blush-navy", "lavender-ink", "olive", "coral", "sky", "cement", "cream-red", "pink-black", "acid", "gold", "steel", "mauve", "denim", "clay", "aqua", "smoke-violet", "night-amber", "eclipse", "snow"];

test('colour pass: every old palette id still opens; inks 4.5:1+ on the dark and on both cloud tones', () => {
  for (const id of OLD_RAIN_PALETTES) assert.equal(rainLyricsV1Settings({ rainLyricsV1: { palette: id } as never }).palette, id, id);
  for (const p of RAIN_PALETTES) {
    for (const c of [p.dark, p.cloudLo, p.cloudHi, p.inkDark, p.inkLight]) assert.match(c, /^#[0-9A-F]{6}$/, p.id);
    assert.ok(rainContrast(p.dark, p.inkDark) >= 12, `${p.id} ink on dark ${rainContrast(p.dark, p.inkDark).toFixed(1)}`);
    assert.ok(rainContrast(p.cloudLo, p.inkLight) >= 4.5 && rainContrast(p.cloudHi, p.inkLight) >= 4.5, `${p.id} ink on cloud`);
    // the invert band always carries readable words
    for (const light of [true, false]) {
      const b = rainBandColors(p, light);
      assert.ok(rainContrast(b.band, b.text) >= 4.5, `${p.id} band (${light ? 'cloud' : 'dark'})`);
    }
  }
  // a dark-cloud palette (light ink on both) used to put light words on a light band
  const ecl = rainColors({ ...RAIN_LYRICS_V1_DEFAULTS, palette: 'eclipse' });
  assert.equal(rainBandColors(ecl, true).text, ecl.dark);
  // the reference keeps its band: black band, light words on the cloud
  const ref = RAIN_PALETTES[0];
  assert.deepEqual(rainBandColors(ref, true), { band: ref.inkLight, text: ref.inkDark });
});

test('new reference effects: all 11 are offered, pickable by "only", and their settings sanitize', () => {
  assert.equal(RAIN_EFFECTS.length, 11);
  for (const e of ['line', 'stack', 'outline', 'layered', 'badge', 'split', 'echo'] as const) {
    assert.ok(RAIN_EFFECTS.includes(e), e);
    const p = planRain([L([['one', 0], ['two', 0.4]], 1.2)], S({ only: e }));
    assert.equal(p.segs[0].effect, e, `only ${e} forces it`);
  }
  const d = rainLyricsV1Settings({ rainLyricsV1: { v: 4 } as never });
  assert.equal(d.bigStyle, 'solid');
  assert.equal(d.lineActive, 'full');
  assert.equal(d.cutShape, 'star');
  assert.equal(d.cutSec, 0.45);
  assert.equal(d.giantSource, 'longest');
  assert.equal(d.scriptFont, 'allison');
  const bad = rainLyricsV1Settings({
    rainLyricsV1: { v: 4, bigStyle: 'nope', lineActive: 'nope', cutShape: 'nope', scriptFont: 'nope', giantSource: 'nope', cutSec: 99 } as never,
  });
  assert.equal(bad.bigStyle, RAIN_LYRICS_V1_DEFAULTS.bigStyle);
  assert.equal(bad.lineActive, RAIN_LYRICS_V1_DEFAULTS.lineActive);
  assert.equal(bad.cutShape, RAIN_LYRICS_V1_DEFAULTS.cutShape);
  assert.equal(bad.scriptFont, RAIN_LYRICS_V1_DEFAULTS.scriptFont);
  assert.equal(bad.giantSource, RAIN_LYRICS_V1_DEFAULTS.giantSource);
  assert.ok(bad.cutSec <= 2, String(bad.cutSec));
});

test('new helpers: giant word source, stack rows, split halves, cutout growth', () => {
  const seg = planRain([L([['a', 0], ['longest', 0.3], ['word', 0.6]], 1.4)], S({ only: 'outline' })).segs[0];
  assert.equal(rainGiantWord(seg, 'longest'), 'longest');
  assert.equal(rainGiantWord(seg, 'first'), 'a');
  assert.equal(rainGiantWord(seg, 'whole'), 'a longest word');
  assert.deepEqual(rainStackRows(['a', 'b', 'c', 'd', 'e'], 2), [['a', 'b'], ['c', 'd'], ['e']]);
  assert.deepEqual(rainSplitParts(5), { top: [0, 1, 2], bottom: [3, 4] });
  assert.deepEqual(rainSplitParts(4), { top: [0, 1], bottom: [2, 3] });
  assert.equal(rainCutProgress(1, 1, 0.45), 0);
  assert.equal(rainCutProgress(1.45, 1, 0.45), 1);
  let prev = -1;
  for (let k = 0; k <= 30; k++) {
    const u = rainCutProgress(1 + (k / 30) * 0.45, 1, 0.45);
    assert.ok(u >= prev - 1e-9 && u >= 0 && u <= 1);
    prev = u;
  }
  assert.equal(rainCutRadius(0, 1080, 1920), 0);
  assert.ok(rainCutRadius(1, 1080, 1920) > Math.hypot(1080, 1920) / 2);
});

test('bars closing: every frame moves smoothly and the finish keeps settling (no freeze or snap)', () => {
  const line = L([['this', 0], ['is', 0.35], ['the', 0.7], ['finish', 1.0]], 2.0);
  const seg = planRain([line], S({ only: 'bars' })).segs[0];
  const st = S({ only: 'bars' });
  const H = 1920;
  let maxStep = 0;
  let prev = rainBarHeight(seg, 0, st);
  for (let k = 1; k <= 120; k++) {
    const t = (k / 120) * 2.0;
    const h = rainBarHeight(seg, t, st);
    maxStep = Math.max(maxStep, Math.abs(h - prev) / H);
    prev = h;
  }
  assert.ok(maxStep < 0.05, `no snapped frame (${maxStep})`);
  const a = rainBarHeight(seg, 1.25, st);
  const b = rainBarHeight(seg, 1.5, st);
  assert.ok(a - b > 0.01, `still settling after the last word (${a} -> ${b})`);
});
