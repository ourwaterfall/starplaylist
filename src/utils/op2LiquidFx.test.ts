/** ourplaylist v2: word extend, word pop, Liquid text v2 (pure parts); Liquid drops / Liquid text v1 removed in v21. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { OP2_DEFAULTS, OP2_VERSION, buildOp2Plan, migrateOp2, ourplaylist2Settings } from './ourplaylist2Style';
import { ourplaylistFontLoads } from './ourplaylistShared';
import {
  OP2_FX_PRESETS,
  OP2_LIQ2_LEN_MAX,
  OP2_LIQ2_LEN_MIN,
  OP2_LIQ2_MIN_LIFE,
  OP2_LIQ2_PHASE,
  OP2_LIQUID_DEFAULTS,
  op2DripSites,
  OP2_EXTEND_REF,
  OP2_EXTEND_REF_SEC,
  op2ExtendHeld,
  op2ExtendIndex,
  op2ExtendProgress,
  op2ExtendRow,
  op2ExtendShift,
  op2SongWordMedian,
  op2FxAny,
  op2FxTargets,
  op2Liq2AutoCount,
  op2Liq2Cover,
  op2Liq2Geom,
  op2Liq2Length,
  op2Liq2Life,
  op2Liq2Plan,
  op2Liq2SagAt,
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

// ---- Liquid text v2 (v23): drips grow out of intact letters ------------------------------------------

const sites = (n: number) => Array.from({ length: n }, (_, i) => ({ funnelCaps: 0.3 + (i % 3) * 0.25 }));
const CAP = 100;
/** A stem's bottom (an "l" / "h" stem 22 px wide), as op2DripSites measures it. */
const STEM = { contact: 22, stroke: 22, wall: 60, cap: CAP };
/** A round bottom (an "o" / "a" bowl): wide, thin bottom stroke. */
const BOWL = { contact: 30, stroke: 34, wall: 14, cap: CAP };
const LIFE = op2Liq2Life(1.02);

/** Coverage map of a drip (x -60..60, y -40..400 px, 1 px grid). */
function coverMap(g: NonNullable<ReturnType<typeof op2Liq2Geom>>, letterA = 0) {
  const out: number[] = [];
  for (let y = -40; y <= 400; y++) for (let x = -60; x <= 60; x++) out.push(op2Liq2Cover(g, x + 0.5, y + 0.5, letterA));
  return out;
}
const at = (m: number[], x: number, y: number) => m[(y + 40) * 121 + (x + 60)];

test('Liquid text v2 (v23): the letter stays intact - the drip only adds below it, the sag is a few %', () => {
  for (const site of [STEM, BOWL])
    for (let u = 0.005; u < 1; u += 0.005) {
      const g = op2Liq2Geom(u, site, 1.3 * CAP, LIFE)!;
      assert.ok(g, `shape at ${u}`);
      // the sag: at most ~2.5 % of a cap, nothing above the bottom 0.4 cap moves
      assert.ok(g.sag >= 0 && g.sag <= 0.025 * CAP + 1e-9, `sag ${g.sag} at ${u}`);
      assert.equal(op2Liq2SagAt(g, 0, -0.41 * CAP, CAP), 0);
      // glyph integrity: the pixels of the letter (a stem x -11..11 up to 2 caps) that still show the
      // letter after the sag (the source a pixel is read from is inside the letter too)
      let mask = 0;
      let kept = 0;
      for (let y = -200; y < 0; y++)
        for (let x = -11; x < 11; x++) {
          mask++;
          const src = y + 0.5 - op2Liq2SagAt(g, x + 0.5, y + 0.5, CAP);
          if (src < 0) kept++;
        }
      assert.ok(kept / mask >= 0.99, `letter kept ${kept / mask} at ${u}`);
      // above the bottom nothing of the drip shows beside the letter (no ledge, no whisker)
      for (let y = -40; y < -1; y++) for (let x = -60; x <= 60; x += 3) assert.equal(op2Liq2Cover(g, x + 0.5, y + 0.5, 0), 0, `above the bottom at ${x},${y} u ${u}`);
    }
  assert.equal(op2Liq2Geom(0, STEM, 130, LIFE), null);
  assert.equal(op2Liq2Geom(1, STEM, 130, LIFE), null);
  assert.equal(op2Liq2Geom(1.2, STEM, 130, LIFE), null);
});

test('Liquid text v2 (v23): the whole life - bead forms, neck stretches and pinches, drop falls and fades, letter clean', () => {
  const P = OP2_LIQ2_PHASE;
  const len = 1.3 * CAP;
  const tip = (u: number) => {
    const m = coverMap(op2Liq2Geom(u, STEM, len, LIFE)!);
    let low = -1;
    for (let y = 0; y <= 400; y++) if (at(m, 0, y) > 0.5) low = y;
    return { m, low };
  };
  // forming: a small bead right under the letter
  const f = tip(P.form * 0.6);
  assert.ok(f.low > 0 && f.low < 0.2 * CAP, `bead ${f.low}`);
  // stretching: the tip goes down ever faster (accelerating), to about the drip's length
  let last = 0;
  let lastStep = 0;
  for (let u = P.form; u < P.detach - 0.01; u += 0.04) {
    const d = tip(u).low;
    assert.ok(d >= last - 1, `monotonic at ${u}`);
    if (u > P.form + 0.1) assert.ok(d - last >= lastStep - 2, `accelerating at ${u}`);
    lastStep = d - last;
    last = d;
  }
  const full = tip(P.detach - 0.002);
  assert.ok(Math.abs(full.low - len) < 0.12 * CAP, `lets go at its length: ${full.low} vs ${len}`);
  assert.ok(full.low < 1.7 * CAP, 'proportionate, not a column down the frame');
  // just after it lets go: a gap on the axis between the stub and the drop
  const g1 = tip(P.detach + 0.05);
  let gap = 0;
  for (let y = 5; y < g1.low; y++) if (at(g1.m, 0, y) < 0.05) gap++;
  assert.ok(gap > 3, `the neck is broken (${gap} px)`);
  // the stub springs back: by the end of the retraction nothing hangs under the letter
  for (const u of [P.retract + 0.01, 0.95]) {
    const m = tip(u).m;
    for (let y = 1; y < 0.3 * CAP; y++) for (let x = -30; x <= 30; x += 2) assert.ok(at(m, x, y) < 0.02, `clean under the letter at ${u} (${x},${y})`);
  }
  // the drop falls on (accelerating) and fades out: at the end of its life it is all but gone
  const late = op2Liq2Geom(0.995, STEM, len, LIFE)!;
  assert.ok(late.alpha < 0.01, `faded: ${late.alpha}`);
  assert.ok(late.sag < 1e-6, 'the sag has recovered');
  const y1 = op2Liq2Geom(P.detach + 0.1, STEM, len, LIFE)!.b1;
  const y2 = op2Liq2Geom(P.detach + 0.2, STEM, len, LIFE)!.b1;
  const y3 = op2Liq2Geom(P.detach + 0.3, STEM, len, LIFE)!.b1;
  assert.ok(y3 - y2 > y2 - y1 && y2 > y1, 'the drop accelerates');
});

test('Liquid text v2 (v23): smooth - no jump between neighbouring moments, anti-aliased edges', () => {
  // ~0.8 ms apart (0.0005 of the life) no pixel may change by more than an edge moving ~3/4 px: a shape
  // popping in or out, a step in the neck or a flicker would change some pixel by ~1
  const grid = (g: NonNullable<ReturnType<typeof op2Liq2Geom>>) => {
    const out: number[] = [];
    for (let y = -10; y <= 360; y += 3) for (let x = -40; x <= 40; x += 2) out.push(op2Liq2Cover(g, x + 0.5, y + 0.5, 0));
    return out;
  };
  for (const site of [STEM, BOWL]) {
    let prev = grid(op2Liq2Geom(0.0005, site, 1.4 * CAP, LIFE)!);
    for (let u = 0.001; u < 0.9995; u += 0.0005) {
      const cur = grid(op2Liq2Geom(u, site, 1.4 * CAP, LIFE)!);
      let worst = 0;
      for (let i = 0; i < cur.length; i++) worst = Math.max(worst, Math.abs(cur[i] - prev[i]));
      assert.ok(worst < 0.75, `${JSON.stringify(site)} jumps by ${worst.toFixed(3)} at ${u.toFixed(4)}`);
      prev = cur;
    }
  }
  // edges are anti-aliased: partial coverage along the bead's side
  const m = coverMap(op2Liq2Geom(0.5, STEM, 130, LIFE)!);
  assert.ok(m.some((c) => c > 0.1 && c < 0.9));
});

test('Liquid text v2 (v23): every drip completes before its text leaves (never cut mid-drip)', () => {
  for (const timing of ['overlap', 'sequential'] as const)
    for (const count of [1, 2, 3, 4])
      for (let seed = 1; seed < 60; seed++) {
        const t0 = 2;
        const end = t0 + 0.6 + (seed % 9) * 0.45;
        const plan = op2Liq2Plan(sites(10), t0, 100, { count, timing, pace: 1.02, lengthPct: 100, seed, end });
        for (const p of plan) {
          assert.ok(p.end <= end - 1 / 30 + 1e-9, `${timing} x${count} seed ${seed}: ends ${p.end} after the text leaves at ${end}`);
          assert.ok(p.life >= OP2_LIQ2_MIN_LIFE * LIFE - 1e-9, 'never a stub of a drip');
          assert.ok(p.start >= t0);
          assert.ok(p.detach < p.end);
        }
      }
  // a screen too short for a drip has none; a shorter one gets a shorter, smaller drip
  assert.equal(op2Liq2Plan(sites(4), 0, 9, { count: 1, timing: 'overlap', pace: 1.02, lengthPct: 100, seed: 3, end: 0.5 }).length, 0);
  const short = op2Liq2Plan(sites(4), 0, 9, { count: 1, timing: 'overlap', pace: 1.02, lengthPct: 100, seed: 3, end: 1.4 });
  const long = op2Liq2Plan(sites(4), 0, 9, { count: 1, timing: 'overlap', pace: 1.02, lengthPct: 100, seed: 3, end: 9 });
  assert.equal(short.length, 1);
  assert.ok(short[0].life < long[0].life && short[0].len < long[0].len);
  // the max length setting caps every drip
  const capped = op2Liq2Plan(sites(9), 0, 30, { count: 2, timing: 'overlap', pace: 1, lengthPct: 200, maxLen: 0.8, seed: 4 });
  assert.ok(capped.length > 5 && capped.every((p) => p.len <= 0.8 + 1e-9));
});

test('Liquid text v2 (v23): the first drip lands on a random word / letter - not always the first', () => {
  for (const W of [2, 3, 5, 8]) {
    // 3 letters a word; words land 0.3 s apart (a line revealed word by word)
    const ss = Array.from({ length: W * 3 }, (_, i) => ({ funnelCaps: 0.3 + (i % 3) * 0.2, word: Math.floor(i / 3) }));
    const words = Array.from({ length: W }, (_, i) => ({ id: i, land: 1 + i * 0.3 }));
    const firstWord: number[] = new Array(W).fill(0);
    const firstLetter = new Set<number>();
    const N = 600;
    for (let seed = 0; seed < N; seed++) {
      const plan = op2Liq2Plan(ss, 1, 60, { count: 1, timing: 'overlap', pace: 1.02, lengthPct: 100, seed: (seed * 7919) % 1000003, words, end: 20 });
      assert.ok(plan.length > 0);
      const f = plan[0];
      firstWord[ss[f.site].word]++;
      firstLetter.add(f.site);
      // it starts only once its word is in
      assert.ok(f.start >= words[ss[f.site].word].land - 1e-9);
    }
    // roughly uniform over the words: word 0 is not favoured, every word gets its turn
    for (let w = 0; w < W; w++) {
      const share = firstWord[w] / N;
      assert.ok(share > 0.5 / W && share < 1.6 / W, `W=${W}: word ${w} first in ${(share * 100).toFixed(1)} %`);
    }
    assert.ok(firstLetter.size >= Math.min(W * 3, 6), `${firstLetter.size} different first letters`);
  }
  // a word with nothing to drip from (all descenders) is skipped, never starting earlier than planned
  const ss = [{ funnelCaps: 0.5, word: 0 }, { funnelCaps: 0.5, word: 2 }];
  const words = [0, 1, 2].map((i) => ({ id: i, land: i }));
  for (let seed = 0; seed < 50; seed++) {
    const full = op2Liq2Plan(ss, 0, 30, { count: 1, timing: 'overlap', pace: 1, lengthPct: 100, seed, words, end: 30 });
    for (let t = 0; t < 4; t += 0.05) {
      const part = op2Liq2Plan(ss, 0, t, { count: 1, timing: 'overlap', pace: 1, lengthPct: 100, seed, words, end: 30 });
      assert.deepEqual(part, full.slice(0, part.length), `seed ${seed} at ${t}: the plan never changes as time goes on`);
    }
  }
});

test('Liquid text v2 (v23): letters at random over the whole line, never the same twice in a row, deterministic', () => {
  for (const timing of ['overlap', 'sequential'] as const)
    for (const count of [1, 2, 3, 4]) {
      const opts = { count, timing, pace: 1, lengthPct: 100, seed: 1234 };
      const plan = op2Liq2Plan(sites(12), 0, 40, opts);
      assert.ok(plan.length > 10, `${timing} x${count}: drips keep coming`);
      for (let i = 1; i < plan.length; i++) {
        assert.notEqual(plan[i].site, plan[i - 1].site, `${timing} x${count}: same letter back to back at ${i}`);
        assert.ok(plan[i].start >= plan[i - 1].start, 'in start order');
        // never a letter whose drip is still running
        for (let j = Math.max(0, i - 8); j < i; j++) if (plan[j].end > plan[i].start) assert.notEqual(plan[i].site, plan[j].site);
      }
      const used = new Set(plan.map((p) => p.site));
      assert.ok(used.size >= 9, `${timing} x${count}: ${used.size} of 12 letters drip`);
      // deterministic: the same plan from the same seed, whatever time it is asked at (preview == export, scrubbing)
      assert.deepEqual(op2Liq2Plan(sites(12), 0, 40, opts), plan);
      const early = op2Liq2Plan(sites(12), 0, 12, opts);
      assert.deepEqual(early, plan.slice(0, early.length));
    }
  const a = op2Liq2Plan(sites(12), 0, 10, { count: 1, timing: 'overlap', pace: 1, lengthPct: 100, seed: op2TextHash('everyone thinks im crazy') });
  const b = op2Liq2Plan(sites(12), 0, 10, { count: 1, timing: 'overlap', pace: 1, lengthPct: 100, seed: op2TextHash('liquid') });
  assert.notDeepEqual(a.map((p) => p.site), b.map((p) => p.site));
  // a one-letter word still drips (the same letter, again and again)
  const one = op2Liq2Plan(sites(1), 0, 8, { count: 2, timing: 'overlap', pace: 1, lengthPct: 100, seed: 1 });
  assert.ok(one.length >= 3 && one.every((p) => p.site === 0));
  // the shape is a pure function of its inputs
  assert.deepEqual(op2Liq2Geom(0.37, STEM, 120, LIFE), op2Liq2Geom(0.37, STEM, 120, LIFE));
});

test('Liquid text v2 (v23): drips at a time and the timing (one after another / overlap slightly)', () => {
  const running = (plan: ReturnType<typeof op2Liq2Plan>, t: number) => plan.filter((p) => p.start <= t && p.end > t).length;
  for (const count of [1, 2, 3, 4]) {
    const seq = op2Liq2Plan(sites(20), 0, 30, { count, timing: 'sequential', pace: 1, lengthPct: 100, seed: 7 });
    let maxSeq = 0;
    for (let t = 0; t < 30; t += 1 / 60) maxSeq = Math.max(maxSeq, running(seq, t));
    assert.equal(maxSeq, count, `one after another: at most ${count} at once`);
  }
  // overlap: in one lane the next starts as the one before lets go; one after another: once it is gone
  const one = op2Liq2Plan(sites(8), 0, 12, { count: 1, timing: 'overlap', pace: 1, lengthPct: 100, seed: 3 });
  for (let i = 1; i < one.length; i++) assert.ok(Math.abs(one[i].start - one[i - 1].detach) < 1e-9);
  assert.ok(one.some((p, i) => i > 0 && running(one, p.start + 0.01) === 2), 'overlap: two briefly at once');
  const seq = op2Liq2Plan(sites(8), 0, 12, { count: 1, timing: 'sequential', pace: 1, lengthPct: 100, seed: 3 });
  for (let i = 1; i < seq.length; i++) assert.ok(seq[i].start >= seq[i - 1].end);
  // a drip lives ~1.6 s at the default pace, faster pace = shorter life
  assert.ok(Math.abs(op2Liq2Life(1.02) - 1.632) < 1e-9);
  assert.ok(op2Liq2Life(0.5) < op2Liq2Life(1.02));
  // lengths: proportionate (about 1-1.7 caps at 100 %), wider bottoms a bit longer
  assert.ok(op2Liq2Length(0.75, 1) <= OP2_LIQ2_LEN_MAX * 1.1 + 1e-9 && op2Liq2Length(0.3, 0) >= OP2_LIQ2_LEN_MIN * 0.9 - 1e-9);
  assert.ok(op2Liq2Length(0.7) > op2Liq2Length(0.3));
  // Auto: one at a time on a word / short line, more on long or fast lines, never more than letters
  assert.equal(op2Liq2AutoCount(6, 1), 1);
  assert.equal(op2Liq2AutoCount(12, 1), 2);
  assert.equal(op2Liq2AutoCount(20, 1), 3);
  assert.equal(op2Liq2AutoCount(30, 1), 4);
  assert.equal(op2Liq2AutoCount(12, 4), 3, 'a fast line gets one more');
  assert.equal(op2Liq2AutoCount(2, 9), 1, 'a short word stays at one');
  assert.equal(op2Liq2AutoCount(40, 9), 4);
  assert.equal(op2TableSmooth([0, 1, 2], 1), 1);
});

