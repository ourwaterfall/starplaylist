/** ourplaylist v2: word extend, word pop, Liquid text v2 (pure parts); Liquid drops / Liquid text v1 removed in v21. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { OP2_DEFAULTS, OP2_VERSION, buildOp2Plan, migrateOp2, ourplaylist2Settings } from './ourplaylist2Style';
import { ourplaylistFontLoads } from './ourplaylistShared';
import {
  OP2_FX_PRESETS,
  OP2_LIQ2_FALL,
  OP2_LIQ2_GROW,
  OP2_LIQ2_LEN_MAX,
  OP2_LIQ2_LEN_MIN,
  OP2_LIQUID_DEFAULTS,
  op2DripSites,
  OP2_EXTEND_REF,
  OP2_EXTEND_REF_SEC,
  OP2_LIQ2_LEAD,
  op2ExtendHeld,
  op2ExtendIndex,
  op2ExtendProgress,
  op2ExtendRow,
  op2ExtendShift,
  op2SongWordMedian,
  op2FxAny,
  op2FxTargets,
  op2Liq2AutoCount,
  op2Liq2Depth,
  op2Liq2Duration,
  op2Liq2Fall,
  op2Liq2GrowFrames,
  op2Liq2Length,
  op2Liq2Plan,
  op2Liq2State,
  op2TableSmooth,
  op2TextHash,
  op2PopFrame,
  sanitizeOp2Liquid,
} from './op2LiquidFx';
import type { LyricLine } from '../types/studio';

const FX = ['extendOn', 'popOn', 'liq2On'] as const;

test('v19: the effects are off by default and on every older save; nothing else moves', () => {
  assert.equal(OP2_VERSION, 19);
  for (const k of FX) assert.equal(OP2_DEFAULTS[k], false, k);
  assert.equal(OP2_DEFAULTS.invertOff, false);
  for (const raw of [{}, { v: 1 }, { v: 10 }, { v: 15 }, { v: 18, palette: 'cherry' }]) {
    const s = ourplaylist2Settings({ ourplaylist2: raw } as never);
    for (const k of FX) assert.equal(s[k], false, `${JSON.stringify(raw)} ${k}`);
    assert.equal(op2FxAny(s), false);
    assert.equal(s.invertOff, false);
  }
  // a v18 save keeps every key it had (the v19 step adds nothing)
  const v18 = { v: 18, palette: 'cherry', lineSize: 120, wmStampToo: false };
  const m = migrateOp2(v18);
  assert.equal(m.v, 19);
  assert.equal(m.palette, 'cherry');
  assert.equal(m.lineSize, 120);
  for (const k of FX) assert.equal(m[k], undefined);
});

test('settings: clamped, unknown values fall back, round-trip through the save', () => {
  const s = sanitizeOp2Liquid({ extendOn: true, extendAlpha: 400, extendMinSec: -1, extendRatio: 99, popTarget: 'x', liq2Every: 0.01, liq2Width: 999, liq2Count: 9, liq2Timing: 'random' });
  assert.equal(s.extendOn, true);
  assert.equal(s.extendAlpha, 100);
  assert.equal(s.extendMinSec, 0.5);
  assert.equal(s.extendRatio, 6);
  assert.equal(s.popTarget, 'big');
  assert.equal(s.liq2Count, 4);
  assert.equal(s.liq2Timing, 'overlap');
  assert.equal(s.liq2Every, 0.4);
  assert.equal(s.liq2Width, 200);
  // the repeated letters are at full opacity by default (the clip)
  assert.equal(OP2_LIQUID_DEFAULTS.extendAlpha, 100);
  const saved = ourplaylist2Settings({ ourplaylist2: { ...OP2_DEFAULTS, liq2On: true, liq2Every: 1.5, popOn: true, popTarget: 'all' } } as never);
  const again = ourplaylist2Settings({ ourplaylist2: saved } as never);
  assert.deepEqual(again, saved);
  assert.equal(again.liq2Every, 1.5);
  assert.equal(op2FxAny(again), true);
  assert.equal(op2FxTargets('big', true), true);
  assert.equal(op2FxTargets('big', false), false);
  assert.equal(op2FxTargets('normal', false), true);
  assert.equal(op2FxTargets('both', true), true);
});

test('presets: every key of the two reference looks is a real setting and survives the save', () => {
  for (const [name, p] of Object.entries(OP2_FX_PRESETS)) {
    for (const k of Object.keys(p)) assert.ok(k in OP2_DEFAULTS, `${name}.${k}`);
    const s = ourplaylist2Settings({ ourplaylist2: { ...OP2_DEFAULTS, ...p } } as never);
    for (const [k, v] of Object.entries(p)) assert.deepEqual((s as unknown as Record<string, unknown>)[k], v, `${name}.${k}`);
  }
  // the looks keep one background: no auto invert at all
  const lyr = [{ id: 'a', text: 'one two', start: 1, end: 2, words: [{ text: 'one', start: 1, end: 1.5 }, { text: 'two', start: 1.5, end: 2 }] }] as unknown as LyricLine[];
  for (const p of Object.values(OP2_FX_PRESETS)) {
    const s = ourplaylist2Settings({ ourplaylist2: { ...OP2_DEFAULTS, ...p } } as never);
    assert.equal(buildOp2Plan(lyr, s, 4).flips.length, 0);
  }
  assert.ok(buildOp2Plan(lyr, OP2_DEFAULTS, 4).flips.length > 0, 'the default still inverts');
  // never another typeface: the Bodoni face of the old Liquid text v1 is not even loaded
  assert.ok(!ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { liq1On: true } }).some((f) => f.includes('Bodoni Moda')));
  assert.ok(!ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: {} }).some((f) => f.includes('Bodoni Moda')));
});

test('word extend: only genuinely long-held words trigger (>= 1.2 s AND > 2.5x the song median)', () => {
  const s = OP2_LIQUID_DEFAULTS;
  // a typical song: words of 0.3-0.6 s
  const song = [0.3, 0.35, 0.4, 0.42, 0.45, 0.5, 0.5, 0.55, 0.6, 0.38, 0.47].map((d, i) => ({ start: i, sungEnd: i + d }));
  const med = op2SongWordMedian(song);
  assert.ok(Math.abs(med - 0.45) < 1e-9, `median ${med}`);
  for (const d of [0.3, 0.4, 0.5, 0.6]) assert.equal(op2ExtendHeld(s, d, med), false, `a normal ${d} s word never extends`);
  assert.equal(op2ExtendHeld(s, 0.5, med), false, 'the 0.5 s "MY" of the clip does not extend');
  assert.equal(op2ExtendHeld(s, 0.5, 0.1), false, 'not even in a song of very short words (the 1.2 s floor)');
  assert.equal(op2ExtendHeld(s, 1.1, 0.2), false, 'under the floor');
  assert.equal(op2ExtendHeld(s, 1.2, 0.4), true, 'held 1.2 s, 3x the median');
  assert.equal(op2ExtendHeld(s, 1.3, 0.6), false, 'held 1.3 s but only 2.2x a slow song median');
  assert.equal(op2ExtendHeld(s, 5.3, med), true, 'the clip: MAN held ~5 s');
  assert.equal(op2ExtendHeld(s, 1.4, 0), true, 'no median known: the floor alone');
  assert.equal(op2ExtendHeld({ extendMinSec: 2, extendRatio: 2.5 }, 1.5, 0.3), false, 'the floor is a setting');
  assert.equal(op2ExtendHeld({ extendMinSec: 1.2, extendRatio: 4 }, 1.5, 0.45), false, 'the ratio is a setting');
  assert.equal(op2SongWordMedian([]), 0);
  // the plan carries the song's median to every line (the renderer's trigger reads it)
  const lyr = [
    { id: 'a', text: 'my moon my', start: 1, end: 2.5, words: [{ text: 'my', start: 1, end: 1.5 }, { text: 'moon', start: 1.5, end: 2 }, { text: 'my', start: 2, end: 2.5 }] },
    { id: 'b', text: 'man', start: 2.5, end: 8, words: [{ text: 'man', start: 2.5, end: 8 }] },
  ] as unknown as LyricLine[];
  const plan = buildOp2Plan(lyr, OP2_DEFAULTS, 10);
  for (const l of plan.lines) assert.ok(Math.abs((l.wordMedian ?? 0) - 0.5) < 1e-9, `${l.wordMedian}`);
  const all = plan.lines.flatMap((l) => l.wordTimes.map((w) => op2ExtendHeld(s, w.sungEnd - w.start, l.wordMedian ?? 0)));
  assert.deepEqual(all, [false, false, false, true], 'only the held "man"');
});

test('word extend: the clip\'s motion - lands at 69 %, steady 38 px a frame, brakes to a stop at 84 %', () => {
  assert.equal(op2ExtendProgress(0), 0);
  assert.ok(Math.abs(op2ExtendProgress(1) - 1) < 1e-12);
  const F = OP2_EXTEND_REF.cruise + OP2_EXTEND_REF.brake;
  const v = (f: number) => (op2ExtendProgress((f + 0.01) / F) - op2ExtendProgress((f - 0.01) / F)) / 0.02;
  assert.ok(Math.abs(v(5) - v(50)) < 1e-9, 'steady speed first');
  assert.ok(Math.abs(v(OP2_EXTEND_REF.cruise - 0.05) - v(OP2_EXTEND_REF.cruise + 0.05)) < v(5) * 0.02, 'no jump into the brake');
  for (let f = 56; f < F; f += 4) assert.ok(v(f + 4) <= v(f) + 1e-9, 'only slows down');
  assert.ok(v(F - 0.05) < v(5) * 0.05, 'to a stop');
  // the clip: 1280 px wide, A pitch 194 px, M+A+N ink 640 px, held past the end of the motion
  const row = op2ExtendRow(OP2_LIQUID_DEFAULTS, 6, 194, 640, 881, 1069);
  assert.equal(row.count, 21, 'MAAAAAAAAAAAAAAAAAAAAAN: 21 As');
  assert.ok(Math.abs(row.travel - 4339) < 60, `travel ${row.travel} (measured 4339)`);
  assert.ok(Math.abs(row.delay - 1 / 30) < 1e-9, 'one frame still');
  assert.ok(Math.abs(row.delay + row.moveSec - OP2_EXTEND_REF_SEC) < 1e-9);
  // measured row positions (px moved since the first frame), frame by frame
  const measured: Array<[number, number]> = [[2, 39], [10, 344], [20, 726], [30, 1105], [50, 1871], [60, 2242], [80, 2901], [100, 3460], [120, 3914], [130, 4089], [140, 4226], [150, 4313], [159, 4339], [175, 4339]];
  for (const [f, px] of measured) {
    const got = op2ExtendShift(row, f / 30);
    assert.ok(Math.abs(got - px) < 45, `frame ${f}: ${got.toFixed(0)} vs ${px}`);
  }
  assert.equal(op2ExtendShift(row, 0), 0);
  assert.equal(op2ExtendShift(row, 1 / 30), 0, 'frame 1 = frame 0 (still)');
  const speed = op2ExtendShift(row, 20 / 30) - op2ExtendShift(row, 19 / 30);
  assert.ok(Math.abs(speed - 38) < 1.2, `steady ${speed} px a frame`);
  // first ink at 881 when it lands, last ink at 1069 once stopped
  assert.ok(Math.abs(881 + 640 + 20 * 194 - row.travel - 1069) < 1e-6);
  // a shorter hold: the same speed and curve, faster in time, fewer letters
  const short = op2ExtendRow(OP2_LIQUID_DEFAULTS, 1.5, 194, 640, 881, 1069);
  assert.ok(short.count >= 2 && short.count < 10, `${short.count}`);
  assert.ok(short.delay + short.moveSec <= 1.5 + 1e-9, 'stops within the hold');
  const ss = op2ExtendShift(short, 6 / 30) - op2ExtendShift(short, 5 / 30);
  assert.ok(ss > 25 && ss < 60, `about the clip's speed: ${ss}`);
  // always at least one extra letter and always moving left
  const tiny = op2ExtendRow(OP2_LIQUID_DEFAULTS, 1.2, 194, 900, 881, 1069);
  assert.ok(tiny.count >= 2 && tiny.travel > 0);
  // Scroll speed: faster = more letters in the same time
  assert.ok(op2ExtendRow({ extendSpeed: 150 }, 6, 194, 640, 881, 1069).count > row.count);
});

test('word pop: springs in, exactly ONE echo copy scales out and fades; no particles; over after its length', () => {
  const s = OP2_LIQUID_DEFAULTS;
  assert.equal(op2PopFrame(s, 2, 1.99), null);
  assert.equal(op2PopFrame(s, 2, 2 + s.popMs / 1000), null);
  const f0 = op2PopFrame(s, 2, 2)!;
  assert.ok(f0.scale < 0.8, `starts small ${f0.scale}`);
  const peak = Math.max(...Array.from({ length: 40 }, (_, i) => op2PopFrame(s, 2, 2 + (i / 40) * 0.52)!.scale));
  assert.ok(peak > 1.02, 'overshoots');
  assert.ok(Math.abs(op2PopFrame(s, 2, 2.5)!.scale - 1) < 0.02, 'settles');
  for (let t = 2; t < 2.5; t += 0.01) assert.ok(op2PopFrame(s, 2, t)!.echoes.length <= 1, 'one echo copy');
  const f = op2PopFrame(s, 2, 2.15)!;
  assert.equal(f.echoes.length, 1);
  assert.ok(f.echoes[0].scale > 1 && f.echoes[0].alpha > 0);
  assert.ok(op2PopFrame(s, 2, 2.45)!.echoes.every((e) => e.alpha < 0.1), 'fades out');
  assert.ok(!('p' in f), 'no particle burst');
});

test('Liquid text v2: the first drip is already running when the text lands (v22)', () => {
  assert.ok(OP2_LIQ2_LEAD <= 0, 'starts no later than the landing');
  const plan = op2Liq2Plan(sites(6), 3, 3.1, { count: 1, timing: 'overlap', pace: 1, lengthPct: 100, seed: 5 });
  assert.equal(plan.length, 1, 'a drip by 0.1 s after landing');
  const st = op2Liq2State(3, plan[0].start, plan[0].len, 1, 50)!;
  assert.ok(st && st.depth > 0.05, `visible on the landing frame: ${st?.depth}`);
  assert.ok(op2Liq2State(3.1, plan[0].start, plan[0].len, 1, 50)!.depth > 0.12, 'and clearly growing 0.1 s later');
  // a growing line: a drip only picks letters already on screen when it starts, and later letters
  // never change an earlier pick
  const avail = (t: number) => (t < 3.5 ? 2 : t < 4.2 ? 5 : 9);
  const a = op2Liq2Plan(sites(9), 3, 8, { count: 2, timing: 'overlap', pace: 1, lengthPct: 100, seed: 11, avail });
  for (const p of a) assert.ok(p.site < avail(p.start), `site ${p.site} at ${p.start}`);
  const early = op2Liq2Plan(sites(5), 3, 4.1, { count: 2, timing: 'overlap', pace: 1, lengthPct: 100, seed: 11, avail });
  assert.deepEqual(early, a.slice(0, early.length), 'the plan does not change as letters come in');
});

test('drip sites: from the letters bottom profile (baseline runs, stroke, funnel, counters)', () => {
  // columns 0-9: an "I" stem; 20-39: a round bottom touching the baseline only in 28-31 with a counter
  const n = 50;
  const bottoms = new Float64Array(n).fill(NaN);
  const counters = new Uint8Array(n);
  for (let i = 0; i < 10; i++) bottoms[i] = 100;
  for (let i = 20; i < 40; i++) {
    bottoms[i] = 100 - Math.abs(i - 29.5) * 2;
    counters[i] = 1;
  }
  const sites = op2DripSites(bottoms, counters, 0, 1, 100, 40);
  assert.equal(sites.length, 2);
  assert.equal(sites[0].x, 5);
  assert.equal(sites[0].counter, false);
  assert.ok(sites[0].stroke >= 9 && sites[0].stroke <= 16.8);
  assert.ok(Math.abs(sites[1].x - 30) < 1);
  assert.equal(sites[1].counter, true);
  assert.ok(sites[1].funnel > sites[1].stroke, 'a round bottom pulls in a wider funnel');
  // with the ink thickness per column: the bar of an L drips, its stem does not
  const lb = new Float64Array(30).fill(100);
  const walls = new Float64Array(30);
  for (let i = 0; i < 30; i++) walls[i] = i < 10 ? 40 : 8;
  const feet = op2DripSites(lb, new Uint8Array(30), 0, 1, 100, 40, new Uint8Array(30).fill(1), walls);
  assert.equal(feet.length, 1);
  assert.ok(feet[0].x > 10, 'the drip is on the bar, not the stem');
  assert.ok(feet[0].x - feet[0].funnel / 2 >= 10 - 1e-6, 'the funnel never takes in the stem');
  assert.ok(feet[0].band > 0 && feet[0].band < 40 * 0.62 + 1e-6, 'only the bar flows');
  // a long flat bottom (z) keeps most of its bar
  const z = op2DripSites(new Float64Array(30).fill(100), new Uint8Array(30), 0, 1, 100, 40, undefined, new Float64Array(30).fill(8));
  assert.equal(z.length, 1);
  assert.ok(z[0].funnel <= 30 * 0.55 + 1e-6);
});

test('drip sites: the stroke wall, the counter the drip drains, and where the next letter starts', () => {
  // cols 20-39: a round bottom with a counter above it (wall 8, counter 50 high, 30 half-wide);
  // cols 50-59: the stem of the next letter (another ink component)
  const n = 60;
  const bottoms = new Float64Array(n).fill(NaN);
  const counters = new Uint8Array(n);
  const inked = new Uint8Array(n);
  const walls = new Float64Array(n);
  const gaps = new Float64Array(n);
  const cHalf = new Float64Array(n);
  const comp = new Float64Array(n).fill(-1);
  for (let i = 20; i < 40; i++) {
    bottoms[i] = 100 - Math.abs(i - 29.5) * 2;
    counters[i] = 1;
    inked[i] = 1;
    walls[i] = 8;
    gaps[i] = 50;
    cHalf[i] = 30;
    comp[i] = 1;
  }
  for (let i = 50; i < 60; i++) {
    bottoms[i] = 100;
    inked[i] = 1;
    walls[i] = 30;
    comp[i] = 2;
  }
  const s = op2DripSites(bottoms, counters, 0, 1, 100, 40, inked, walls, gaps, cHalf, comp);
  const o = s.find((q) => q.counter);
  assert.ok(o, 'the round bottom over a counter is a hollow site');
  assert.equal(o!.wall, 8);
  assert.equal(o!.counterH, 50);
  assert.equal(o!.counterW, 30);
  assert.ok(Math.abs(o!.nearR - (50 - o!.x)) < 1e-6, 'the limit is the next letter, from the axis');
  assert.ok(o!.nearR > o!.funnel / 2, 'the next letter is past the funnel');
  assert.ok(o!.gapR <= o!.nearR + 1e-6, 'the free space ends before the next letter');
  assert.equal(o!.nearL, Infinity, 'nothing on the left');
});

test('v22 settings: the rebuilt word extend drops the old trail keys; old saves keep working', () => {
  const d = OP2_LIQUID_DEFAULTS;
  assert.equal(d.extendLetter, 'vowel');
  assert.equal(d.extendMinSec, 1.2);
  assert.equal(d.extendRatio, 2.5);
  assert.equal(d.extendAlpha, 100);
  assert.equal(d.extendSpeed, 100);
  const old = sanitizeOp2Liquid({ extendOn: true, liq1On: true, extendMotion: 'instant', extendFollow: false, extendLength: 150, extendOpacity: 50, extendMinSec: 0.45, extendLetter: 7, popEchoes: 5, popParticles: 80 });
  assert.equal(old.extendOn, true);
  assert.equal(old.extendLetter, 'vowel');
  assert.equal(old.extendAlpha, 100, 'the old 50 % trail is not carried over');
  assert.equal(old.extendMinSec, 1.2, 'an old (pre-v22) "held at least" is reset to the new default');
  assert.equal(sanitizeOp2Liquid({ extendMinSec: 2, extendRatio: 3 }).extendMinSec, 2);
  for (const k of ['extendMotion', 'extendFollow', 'extendLength', 'extendOpacity', 'popEchoes', 'popParticles']) assert.ok(!(k in old), k);
  assert.equal(sanitizeOp2Liquid({ extendLetter: 'last' }).extendLetter, 'last');
});

test('word extend: which letter stretches', () => {
  assert.equal(op2ExtendIndex('love', 'vowel'), 3, 'loveeee');
  assert.equal(op2ExtendIndex('MAN', 'vowel'), 1, 'maaaan (video 3)');
  assert.equal(op2ExtendIndex('MAN', 'last'), 2);
  assert.equal(op2ExtendIndex('night', 'vowel'), 1);
  assert.equal(op2ExtendIndex('baby', 'vowel'), 3);
  assert.equal(op2ExtendIndex('hmm', 'vowel'), 2, 'no vowel: the last letter');
});

test('v21: Liquid drops and Liquid text v1 are gone; old saves migrate safely', () => {
  // a save with Liquid drops on gets the letters dripping (Liquid text v2); v1 is simply off
  const drops = ourplaylist2Settings({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 19, dropsOn: true, dropsAmount: 5, dropsTarget: 'big' } } as never);
  assert.equal(drops.liq2On, true);
  const v1 = ourplaylist2Settings({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 19, liq1On: true, liq1Melt: 'all', liq1Serif: true, liq1Glow: 100 } } as never);
  assert.equal(v1.liq2On, false);
  assert.equal(op2FxAny(v1), false, 'a v1-only save takes the plain path again');
  for (const st of [drops, v1]) {
    const keys = Object.keys(st);
    assert.ok(!keys.some((k) => k.startsWith('drops') || k.startsWith('liq1')), `removed keys dropped: ${keys.filter((k) => k.startsWith('drops') || k.startsWith('liq1'))}`);
    // and the result round-trips
    assert.deepEqual(ourplaylist2Settings({ ourplaylist2: st } as never), st);
  }
  // both on: v2 on, nothing else carried over
  const both = sanitizeOp2Liquid({ dropsOn: true, liq1On: true, liq2On: false });
  assert.equal(both.liq2On, true);
  assert.ok(!('dropsOn' in both) && !('liq1On' in both));
  // the new drip settings: Auto count and Overlap slightly by default
  assert.equal(OP2_LIQUID_DEFAULTS.liq2Count, 0);
  assert.equal(OP2_LIQUID_DEFAULTS.liq2Timing, 'overlap');
  assert.equal(sanitizeOp2Liquid({ liq2Count: 3, liq2Timing: 'sequential' }).liq2Count, 3);
  assert.equal(sanitizeOp2Liquid({ liq2Count: 3, liq2Timing: 'sequential' }).liq2Timing, 'sequential');
  assert.equal(sanitizeOp2Liquid({ liq2Count: 2.6 }).liq2Count, 3);
});

test('Liquid text v2: the measured drip (reference 30 fps): growth curve, length by letter, fall, stub', () => {
  // growth: the I's measured curve, smooth (C1) and accelerating; the inverse finds the frames back
  assert.equal(op2Liq2Depth(0), 0);
  assert.ok(Math.abs(op2Liq2Depth(31) - 4.133) < 1e-9, 'the I: 4.13 caps after 31 frames');
  let prev = 0;
  let prevStep = 0;
  for (let n = 0.25; n < OP2_LIQ2_GROW.length + 10; n += 0.25) {
    const d = op2Liq2Depth(n);
    assert.ok(d >= prev - 1e-9, `monotonic at ${n}`);
    const step = d - prev;
    if (n > 4) assert.ok(step >= prevStep - 0.02, `accelerating, no jerk at ${n}`);
    prev = d;
    prevStep = step;
  }
  for (const len of [0.5, 2, 4.17, 5.35, 6.74]) assert.ok(Math.abs(op2Liq2Depth(op2Liq2GrowFrames(len)) - len) < 1e-6);
  // wider letters hang longer (reference: I 4.17, D 5.35, U 6.74 caps)
  assert.ok(Math.abs(op2Liq2Length(0.3) - OP2_LIQ2_LEN_MIN) < 1e-9);
  assert.ok(Math.abs(op2Liq2Length(0.75) - OP2_LIQ2_LEN_MAX) < 1e-9);
  assert.ok(op2Liq2Length(0.6) > op2Liq2Length(0.3));
  // a drip's life: grow (pinch closes in the last frames), let go, fall (accelerating), gone
  const len = 4.17;
  const nd = op2Liq2GrowFrames(len);
  assert.ok(Math.abs(nd - 31.1) < 0.6, `the I lets go after ~31 frames (${nd})`);
  const at = (f: number) => op2Liq2State(f / 30, 0, len, 1, 50)!;
  assert.equal(at(5).fall, false);
  assert.equal(at(5).pinch, 0);
  assert.ok(at(nd - 1).pinch > 0.5);
  assert.equal(at(nd + 0.5).fall, true);
  let last = -1;
  let lastV = 0;
  for (let m = 0.5; m < 14; m += 0.5) {
    const st = at(nd + m);
    const v = st.shift - last;
    if (last >= 0 && m > 2) assert.ok(v >= lastV - 1e-6, 'the drop accelerates');
    last = st.shift;
    lastV = v;
    assert.ok(st.stretch >= 1);
  }
  // the measured fall table, and scaled by the drip's length: the I's top 1.08 -> 4.59 caps in 10 frames
  OP2_LIQ2_FALL.forEach((v, m) => assert.ok(Math.abs(op2Liq2Fall(m) - v) < 0.003, `frame ${m}`));
  assert.ok(Math.abs(0.26 * len + op2Liq2Fall(10) * len - 4.59) < 0.2, "I and D averaged");
  assert.equal(op2Liq2State(-0.1, 0, len, 1, 50), null, 'nothing before it starts');
  assert.equal(op2Liq2State(5, 0, len, 1, 6), null, 'gone once the drop has left the screen');
  // C1 table reading
  assert.equal(op2TableSmooth([0, 1, 2], 1), 1);
  assert.ok(Math.abs(op2TableSmooth([0, 1, 2, 3], 1.5) - 1.5) < 1e-9);
});

const sites = (n: number) => Array.from({ length: n }, (_, i) => ({ funnelCaps: 0.3 + (i % 3) * 0.25 }));

test('Liquid text v2: letters picked at random over the whole line, never the same twice in a row, deterministic', () => {
  for (const timing of ['overlap', 'sequential'] as const)
    for (const count of [1, 2, 3, 4]) {
      const opts = { count, timing, pace: 1, lengthPct: 100, seed: 1234 };
      const plan = op2Liq2Plan(sites(12), 0, 30, opts);
      assert.ok(plan.length > 10, `${timing} x${count}: drips keep coming`);
      for (let i = 1; i < plan.length; i++) {
        assert.notEqual(plan[i].site, plan[i - 1].site, `${timing} x${count}: same letter back to back at ${i}`);
        assert.ok(plan[i].start >= plan[i - 1].start, 'in start order');
        // never a letter that is still hanging
        for (let j = Math.max(0, i - 8); j < i; j++) if (plan[j].detach > plan[i].start) assert.notEqual(plan[i].site, plan[j].site);
      }
      // over the whole line, not just its first letter
      const used = new Set(plan.map((p) => p.site));
      assert.ok(used.size >= 9, `${timing} x${count}: ${used.size} of 12 letters drip`);
      assert.ok(!plan.every((p) => p.site === 0));
      // deterministic: the same plan from the same seed, whatever time it is asked at (preview == export, scrubbing)
      assert.deepEqual(op2Liq2Plan(sites(12), 0, 30, opts), plan);
      const early = op2Liq2Plan(sites(12), 0, 12, opts);
      assert.deepEqual(early, plan.slice(0, early.length));
    }
  // another line (seed) picks other letters
  const a = op2Liq2Plan(sites(12), 0, 10, { count: 1, timing: 'overlap', pace: 1, lengthPct: 100, seed: op2TextHash('everyone thinks im crazy') });
  const b = op2Liq2Plan(sites(12), 0, 10, { count: 1, timing: 'overlap', pace: 1, lengthPct: 100, seed: op2TextHash('liquid') });
  assert.notDeepEqual(a.map((p) => p.site), b.map((p) => p.site));
  // a one-letter word still drips (the same letter, again and again)
  const one = op2Liq2Plan(sites(1), 0, 5, { count: 2, timing: 'overlap', pace: 1, lengthPct: 100, seed: 1 });
  assert.ok(one.length >= 3 && one.every((p) => p.site === 0));
});

test('Liquid text v2: drips at a time and the timing (one after another / overlap slightly)', () => {
  const hanging = (plan: ReturnType<typeof op2Liq2Plan>, t: number) => plan.filter((p) => p.start <= t && p.detach > t).length;
  for (const count of [1, 2, 3, 4]) {
    const seq = op2Liq2Plan(sites(20), 0, 20, { count, timing: 'sequential', pace: 1, lengthPct: 100, seed: 7 });
    const ovl = op2Liq2Plan(sites(20), 0, 20, { count, timing: 'overlap', pace: 1, lengthPct: 100, seed: 7 });
    let maxSeq = 0;
    let maxOvl = 0;
    for (let t = 0; t < 20; t += 1 / 60) {
      maxSeq = Math.max(maxSeq, hanging(seq, t));
      maxOvl = Math.max(maxOvl, hanging(ovl, t));
    }
    assert.equal(maxSeq, count, `one after another: at most ${count} hanging`);
    assert.ok(maxOvl > count && maxOvl <= count * 2, `overlap: briefly ${maxOvl} hanging`);
  }
  // overlap: in one lane the next starts 80 % through the one before (reference 83-94 %)
  const one = op2Liq2Plan(sites(8), 0, 10, { count: 1, timing: 'overlap', pace: 1, lengthPct: 100, seed: 3 });
  for (let i = 1; i < one.length; i++) {
    const f = (one[i].start - one[i - 1].start) / (one[i - 1].detach - one[i - 1].start);
    assert.ok(Math.abs(f - 0.8) < 1e-6, `${f}`);
  }
  // one after another: the next starts only once the one before has let go
  const seq = op2Liq2Plan(sites(8), 0, 10, { count: 1, timing: 'sequential', pace: 1, lengthPct: 100, seed: 3 });
  for (let i = 1; i < seq.length; i++) assert.ok(seq[i].start >= seq[i - 1].detach);
  // a reference-length drip takes about a second at pace 1
  const d = op2Liq2Duration(op2Liq2Length(0.6), 1);
  assert.ok(d > 0.9 && d < 1.3, `${d}`);
  // Auto: one at a time on a word / short line, more on long or fast lines, never more than letters
  assert.equal(op2Liq2AutoCount(6, 1), 1);
  assert.equal(op2Liq2AutoCount(12, 1), 2);
  assert.equal(op2Liq2AutoCount(20, 1), 3);
  assert.equal(op2Liq2AutoCount(30, 1), 4);
  assert.equal(op2Liq2AutoCount(12, 4), 3, 'a fast line gets one more');
  assert.equal(op2Liq2AutoCount(2, 9), 1, 'a short word stays at one');
  assert.equal(op2Liq2AutoCount(40, 9), 4);
});
