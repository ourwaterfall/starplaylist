/** ourplaylist v2, v19: word extend, word pop, liquid drops, Liquid text v1 / v2 (pure parts). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { OP2_DEFAULTS, OP2_VERSION, buildOp2Plan, migrateOp2, ourplaylist2Settings } from './ourplaylist2Style';
import { ourplaylistFontLoads } from './ourplaylistShared';
import {
  OP2_FX_PRESETS,
  OP2_LIQ2_DETACH,
  OP2_LIQ2_GROW,
  OP2_LIQ2_LEAD,
  OP2_LIQUID_DEFAULTS,
  op2DripSites,
  op2DropState,
  op2ExtendGlide,
  op2ExtendIndex,
  op2Liq2Order,
  op2ExtendTrail,
  op2FxAny,
  op2FxTargets,
  op2Liq1IsAccent,
  op2Liq1MeltLen,
  op2Liq1MeltP,
  op2Liq1Melts,
  op2Liq1Word,
  op2Liq2Depth,
  op2Liq2DropWidth,
  op2Liq2FallTop,
  op2Liq2Hollow,
  op2Liq2Phase,
  op2Liq2Width,
  op2PopFrame,
  op2PopParticles,
  op2SiteOrder,
  sanitizeOp2Liquid,
} from './op2LiquidFx';
import { liq1RowBreak } from './op2Liq1Type';
import type { LyricLine } from '../types/studio';

const FX = ['extendOn', 'popOn', 'dropsOn', 'liq1On', 'liq2On'] as const;

test('v19: all five effects are off by default and on every older save; nothing else moves', () => {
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
  const s = sanitizeOp2Liquid({ extendOn: true, extendOpacity: 400, extendMinSec: -1, popEchoes: 9.6, popTarget: 'x', dropsAmount: 0, liq1Accent: 'green', liq1AccentEvery: 7, liq1Melt: 'never', liq2Every: 0.01, liq2Width: 999 });
  assert.equal(s.extendOn, true);
  assert.equal(s.extendOpacity, 100);
  assert.equal(s.extendMinSec, 0.15);
  assert.equal(s.popEchoes, 6);
  assert.equal(s.popTarget, 'big');
  assert.equal(s.dropsAmount, 1);
  assert.equal(s.liq1Accent, OP2_LIQUID_DEFAULTS.liq1Accent);
  assert.equal(s.liq1AccentEvery, 4);
  assert.equal(s.liq1Melt, 'accent');
  assert.equal(s.liq2Every, 0.4);
  assert.equal(s.liq2Width, 200);
  // the trail is 50 % by default (the ask)
  assert.equal(OP2_LIQUID_DEFAULTS.extendOpacity, 50);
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
  // Liquid text v1's face is loaded up front (preview + export) only when it is on
  // v20: never another typeface, so the Bodoni face is not even loaded
  assert.ok(!ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { liq1On: true } }).some((f) => f.includes('Bodoni Moda')));
  assert.ok(!ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { liq1On: true, liq1Serif: false } }).some((f) => f.includes('Bodoni Moda')));
  assert.ok(!ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: {} }).some((f) => f.includes('Bodoni Moda')));
});

test('word extend: copies of the last letter slide in from the right into a 50 % trail, then slide back', () => {
  const s = OP2_LIQUID_DEFAULTS;
  assert.equal(s.extendMotion, 'smooth', 'smooth slide by default');
  const word = { start: 1, sungEnd: 2.2 };
  assert.deepEqual(op2ExtendTrail(s, { start: 1, sungEnd: 1.3 }, 1.2, 100, 20, 900), [], 'a short word gets no trail');
  assert.deepEqual(op2ExtendTrail(s, word, 0.9, 100, 20, 900), [], 'nothing before the word');
  const full = op2ExtendTrail(s, word, 2.15, 100, 20, 900);
  assert.equal(full.length, 10, '100 % = 10 letters');
  // settled: one copy per slot, left to right, never over the word, exactly the trail opacity (50 %)
  full.forEach((c, k) => {
    assert.ok(Math.abs(c.x - (100 + k * 20)) < 1e-6, `slot ${k} ${c.x}`);
    assert.equal(c.alpha, 0.5);
  });
  // still sliding: every copy right of its slot, moving left, never left of the word's end
  let prev = op2ExtendTrail(s, word, 1.02, 100, 20, 900);
  for (let t = 1.04; t <= 2.2; t += 0.02) {
    const cur = op2ExtendTrail(s, word, t, 100, 20, 900);
    cur.forEach((c, k) => {
      assert.ok(c.x >= 100 + k * 20 - 1e-6, 'never past its slot');
      assert.ok(c.x >= 100 - 1e-6, 'never over the word');
    });
    if (prev.length && cur.length) assert.ok(cur[0].x <= prev[0].x + 1e-6, 'right -> left only');
    prev = cur;
  }
  // smooth: the slide speed has no jumps (frame-to-frame steps change gradually)
  const xs: number[] = [];
  for (let t = 1.05; t < 1.95; t += 1 / 60) xs.push(op2ExtendTrail(s, word, t, 100, 20, 900)[0].x);
  const v = xs.slice(1).map((x, i) => x - xs[i]);
  const dv = v.slice(1).map((x, i) => Math.abs(x - v[i]));
  assert.ok(Math.max(...dv) < Math.max(...v.map(Math.abs)) * 0.2, 'no sudden speed changes');
  // over: the row retracts left behind the word's end (copies that reach it are dropped) and fades a little; gone after 0.28 s
  const out = op2ExtendTrail(s, word, 2.35, 100, 20, 900);
  assert.ok(out.length > 0 && out.length < full.length);
  assert.ok(out.every((c) => c.x + 20 > 100 && c.alpha < 0.5 && c.alpha >= 0.25));
  assert.deepEqual(op2ExtendTrail(s, word, 2.5, 100, 20, 900), []);
  // capped to the room on the right (at least 4 letters), longer with Trail length
  assert.equal(op2ExtendTrail({ ...s, extendFollow: false }, word, 2.15, 100, 20, 60).length, 4);
  // Follow (default): the whole trail, panned so its head stays in view
  const fi: { head: number; pan?: number } = { head: 0 };
  assert.equal(op2ExtendTrail(s, word, 2.15, 100, 20, 60, fi).length, 10);
  assert.ok(Math.abs((fi.pan ?? 0) - (10 * 20 - 60)) < 1e-6, 'pans by the overflow once settled');
  assert.equal(op2ExtendTrail({ ...s, extendLength: 200 }, word, 2.15, 100, 20, 900).length, 20);
  assert.ok(op2ExtendTrail({ ...s, extendOpacity: 80 }, word, 2.15, 100, 20, 900)[0].alpha > 0.7);
});

test('word extend: Instant puts each copy straight in its slot, one after another', () => {
  const s = { ...OP2_LIQUID_DEFAULTS, extendMotion: 'instant' as const };
  const word = { start: 1, sungEnd: 2.2 };
  const early = op2ExtendTrail(s, word, 1.3, 100, 20, 900);
  const late = op2ExtendTrail(s, word, 2.0, 100, 20, 900);
  assert.ok(early.length > 0 && early.length < late.length);
  for (const cs of [early, late]) cs.forEach((c, k) => assert.ok(Math.abs(c.x - (100 + k * 20)) < 1e-6 && c.alpha === 0.5));
});

test('word extend: the smooth glide runs at a steady speed, then eases to a stop (reference video 3)', () => {
  assert.equal(op2ExtendGlide(0), 0);
  assert.ok(Math.abs(op2ExtendGlide(1) - 1) < 1e-9);
  const d = (q: number) => (op2ExtendGlide(q + 1e-4) - op2ExtendGlide(q - 1e-4)) / 2e-4;
  assert.ok(Math.abs(d(0.1) - d(0.35)) < 1e-6, 'constant speed first');
  assert.ok(Math.abs(d(0.4 - 1e-3) - d(0.4 + 1e-3)) < 0.01, 'no jump in speed');
  assert.ok(d(0.999) < 0.01, 'eases to a stop');
});

test('word pop: springs in, echoes scale out and fade, particles fly out; over after its length', () => {
  const s = OP2_LIQUID_DEFAULTS;
  assert.equal(op2PopFrame(s, 2, 1.99), null);
  assert.equal(op2PopFrame(s, 2, 2 + s.popMs / 1000), null);
  const f0 = op2PopFrame(s, 2, 2)!;
  assert.ok(f0.scale < 0.8, `starts small ${f0.scale}`);
  const peak = Math.max(...Array.from({ length: 40 }, (_, i) => op2PopFrame(s, 2, 2 + (i / 40) * 0.52)!.scale));
  assert.ok(peak > 1.02, 'overshoots');
  assert.ok(Math.abs(op2PopFrame(s, 2, 2.5)!.scale - 1) < 0.02, 'settles');
  const f = op2PopFrame(s, 2, 2.15)!;
  assert.equal(f.echoes.length, 3);
  for (let j = 1; j < f.echoes.length; j++) {
    assert.ok(f.echoes[j].scale > f.echoes[j - 1].scale, 'outer echoes bigger');
    assert.ok(f.echoes[j].alpha < f.echoes[j - 1].alpha, 'and fainter');
  }
  assert.ok(op2PopFrame(s, 2, 2.45)!.echoes.every((e) => e.alpha < 0.1), 'fades out');
  assert.equal(op2PopFrame({ ...s, popEchoes: 0 }, 2, 2.2)!.echoes.length, 0);
  const p1 = op2PopParticles(7, 1, 14, 0.5, 100);
  assert.deepEqual(p1, op2PopParticles(7, 1, 14, 0.5, 100), 'deterministic');
  assert.ok(p1.length > 8);
  const p2 = op2PopParticles(7, 1, 14, 0.8, 100);
  const common = p1.filter((p) => p2.some((q) => q.ang === p.ang));
  assert.ok(common.every((p) => p2.find((q) => q.ang === p.ang)!.dist >= p.dist), 'particles only move outward');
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
  // the order visits every site once before repeating, and depends on the seed
  const o = op2SiteOrder(6, 3);
  assert.deepEqual([...o].sort(), [0, 1, 2, 3, 4, 5]);
  assert.notDeepEqual(op2SiteOrder(6, 3), op2SiteOrder(6, 4));
});

test('Liquid text v2: the reference drip curve (30 fps), pinch, fall, one drip a beat', () => {
  // the measured curve: grows ever faster to 3.95 caps when it lets go after 30.5 frames
  for (let i = 1; i < OP2_LIQ2_GROW.length; i++) assert.ok(OP2_LIQ2_GROW[i] > OP2_LIQ2_GROW[i - 1]);
  for (let i = 3; i < OP2_LIQ2_GROW.length; i++) assert.ok(OP2_LIQ2_GROW[i] - OP2_LIQ2_GROW[i - 1] >= OP2_LIQ2_GROW[i - 1] - OP2_LIQ2_GROW[i - 2] - 0.01, `accelerates at ${i}`);
  assert.equal(op2Liq2Depth(30), 3.95);
  assert.ok(Math.abs(op2Liq2Depth(10) - 0.405) < 1e-9);
  const s = OP2_LIQUID_DEFAULTS;
  const t0 = 5;
  assert.equal(op2Liq2Phase(t0, t0, 0, s, 20), null, 'the first drip starts 4 frames after the word lands');
  const g = op2Liq2Phase(t0 + OP2_LIQ2_LEAD + 20 / 30, t0, 0, s, 20)!;
  assert.equal(g.kind, 'grow');
  assert.ok(g.kind === 'grow' && Math.abs(g.depth - op2Liq2Depth(20 * (1.0167 / 1.02))) < 0.05);
  const pinching = op2Liq2Phase(t0 + OP2_LIQ2_LEAD + 29.5 / 30, t0, 0, s, 20)!;
  assert.ok(pinching.kind === 'grow' && pinching.pinch > 0.5);
  const fall1 = op2Liq2Phase(t0 + OP2_LIQ2_LEAD + (OP2_LIQ2_DETACH + 1) / 30, t0, 0, s, 20)!;
  const fall5 = op2Liq2Phase(t0 + OP2_LIQ2_LEAD + (OP2_LIQ2_DETACH + 5) / 30, t0, 0, s, 20)!;
  assert.ok(fall1.kind === 'fall' && fall5.kind === 'fall');
  if (fall1.kind === 'fall' && fall5.kind === 'fall') {
    assert.ok(fall5.top > fall1.top && fall5.len > fall1.len, 'falls and stretches');
    assert.ok(fall1.stub > fall5.stub, 'the stub springs back');
  }
  assert.equal(op2Liq2Phase(t0 + 3, t0, 0, s, 2), null, 'gone once off the frame');
  // drip k starts k intervals later
  const k1 = op2Liq2Phase(t0 + OP2_LIQ2_LEAD + s.liq2Every + 0.1, t0, 1, s, 20)!;
  assert.ok(k1.kind === 'grow' && k1.n > 2 && k1.n < 4);
  // falling drop keeps accelerating past the measured frames
  assert.ok(op2Liq2FallTop(20) - op2Liq2FallTop(19) > op2Liq2FallTop(12) - op2Liq2FallTop(11));
  // shape: the funnel starts at the full stroke (or the round bottom's width), the long body is
  // 0.66 of the stroke, the tip closes, the pinch nearly closes the neck
  assert.ok(Math.abs(op2Liq2Width(0, 3, 0) - 1) < 1e-9);
  assert.ok(Math.abs(op2Liq2Width(1.5, 3, 0) - 0.66) < 0.02);
  assert.ok(op2Liq2Width(2.99, 3, 0) < 0.15);
  assert.ok(op2Liq2Width(0.6, 3.5, 1) < 0.05);
  assert.ok(op2Liq2Width(0, 3, 0, 100, 2) > 1.9);
  assert.equal(op2Liq2DropWidth(0), 0);
  assert.ok(op2Liq2DropWidth(0.6) > op2Liq2DropWidth(0.1), 'pointed top, fat middle');
  assert.equal(op2Liq2Hollow(0.6, 1), 0, 'no hollow while short');
  assert.ok(op2Liq2Hollow(0.6, 3) > 0.1);
});

test('liquid drops: swell, pinch, drop falls with gravity, then the next one', () => {
  const s = OP2_LIQUID_DEFAULTS;
  const seen = { hang: 0, drops: 0 };
  let lastY = -1;
  for (let t = 0; t < 6; t += 1 / 30) {
    const st = op2DropState(t, 0, 0, s, 7);
    seen.hang = Math.max(seen.hang, st.hang);
    if (st.drops.length) {
      seen.drops++;
      if (lastY >= 0 && st.drops.length === 1) assert.ok(st.drops[0].y >= lastY - 1e-9 || st.drops[0].y < 2, 'drops only fall');
      lastY = st.drops[0].y;
    }
  }
  assert.ok(seen.hang > 0.6 && seen.drops > 10);
  assert.deepEqual(op2DropState(-1, 0, 0, s, 7).drops, []);
  assert.deepEqual(op2DropState(2.5, 0, 3, s, 7), op2DropState(2.5, 0, 3, s, 7));
});

test('Liquid text v1: accent lines, word reveal, melt timing, rows', () => {
  const s = OP2_LIQUID_DEFAULTS;
  assert.deepEqual([0, 1, 2, 3].map((i) => op2Liq1IsAccent(s, i)), [false, true, false, true]);
  assert.deepEqual([0, 1, 2, 3].map((i) => op2Liq1IsAccent({ liq1AccentEvery: 0 }, i)), [false, false, false, false]);
  assert.deepEqual([0, 1].map((i) => op2Liq1Melts(s, i)), [false, true]);
  assert.deepEqual([0, 1].map((i) => op2Liq1Melts({ ...s, liq1Melt: 'all' }, i)), [true, true]);
  assert.deepEqual([0, 1].map((i) => op2Liq1Melts({ ...s, liq1Melt: 'off' }, i)), [false, false]);
  // a word comes in dim and brightens in ~0.2 s; on accent lines it flashes white first
  assert.ok(op2Liq1Word(1, 1, false, true).alpha < 0.4);
  assert.equal(op2Liq1Word(1.3, 1, false, true).alpha, 1);
  assert.equal(op2Liq1Word(1.05, 1, true, true).white, 1);
  assert.equal(op2Liq1Word(1.6, 1, true, true).white, 0);
  assert.equal(op2Liq1Word(1.05, 1, true, false).white, 0);
  // melt: once sung (reference) it starts when the voice ends; 'leave' ends with the line
  assert.equal(op2Liq1MeltP(11.2, 12.3, 800, 'sung', 11.25), 0);
  assert.ok(op2Liq1MeltP(11.65, 12.3, 800, 'sung', 11.25) > 0.45);
  assert.equal(op2Liq1MeltP(12.1, 12.3, 800, 'sung', 11.25), 1);
  assert.ok(Math.abs(op2Liq1MeltP(11.65, 12.3, 800, 'leave', 11.25) - (11.65 - 11.5) / 0.8) < 1e-9);
  assert.equal(op2Liq1MeltP(12.0, 12.3, 800, 'sung', 12.2), (12.0 - 11.5) / 0.8, 'never so late it cannot finish');
  for (let i = 0; i < 20; i++) assert.ok(op2Liq1MeltLen(0.8, i, 7) > op2Liq1MeltLen(0.4, i, 7), 'longer as it melts');
  assert.equal(op2Liq1MeltLen(0, 3, 7), 0);
  // two rows like the reference
  assert.equal(liq1RowBreak(['WAIT', 'FOR', 'ME', 'TO', 'COME', 'HOME']), 3);
  assert.equal(liq1RowBreak(['AND', 'IF', 'YOU', 'HURT', 'ME']), 3);
  assert.equal(liq1RowBreak(["THAT'S", 'OKAY', 'BABY,']), 1);
  assert.equal(liq1RowBreak(['ONLY', 'WORDS', 'BLEED']), 2);
  assert.equal(liq1RowBreak(['LET', 'YOU', 'GO']), 0);
});

test('v20 settings: new defaults, older saves keep working, no other typeface and no glow', () => {
  const d = OP2_LIQUID_DEFAULTS;
  assert.equal(d.extendMotion, 'smooth');
  assert.equal(d.extendLetter, 'vowel');
  assert.equal(d.extendFollow, true);
  assert.equal(d.extendOpacity, 50);
  // a v19 save (no new keys, the Bodoni switch and glow on): migrates without error, fonts / glow dropped
  const old = sanitizeOp2Liquid({ extendOn: true, liq1On: true, liq1Serif: true, liq1Glow: 140, extendMotion: 'wobbly', extendLetter: 7 });
  assert.equal(old.extendOn, true);
  assert.equal(old.liq1Serif, false);
  assert.equal(old.liq1Glow, 0);
  assert.equal(old.extendMotion, 'smooth');
  assert.equal(old.extendLetter, 'vowel');
  assert.equal(sanitizeOp2Liquid({ extendMotion: 'instant', extendLetter: 'last', extendFollow: false }).extendMotion, 'instant');
  assert.equal(sanitizeOp2Liquid({ extendLetter: 'last' }).extendLetter, 'last');
  assert.equal(sanitizeOp2Liquid({ extendFollow: false }).extendFollow, false);
  // through the style's own migration too
  const st = ourplaylist2Settings({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 19, liq1On: true, liq1Serif: true, liq1Glow: 100 } } as never);
  assert.equal(st.liq1Serif, false);
  assert.equal(st.liq1Glow, 0);
  assert.equal(OP2_FX_PRESETS.liq1.liq1Serif, false);
  assert.equal(OP2_FX_PRESETS.liq1.liq1Glow, 0);
});

test('word extend: which letter stretches', () => {
  assert.equal(op2ExtendIndex('love', 'vowel'), 3, 'loveeee');
  assert.equal(op2ExtendIndex('MAN', 'vowel'), 1, 'maaaan (video 3)');
  assert.equal(op2ExtendIndex('MAN', 'last'), 2);
  assert.equal(op2ExtendIndex('night', 'vowel'), 1);
  assert.equal(op2ExtendIndex('baby', 'vowel'), 3);
  assert.equal(op2ExtendIndex('hmm', 'vowel'), 2, 'no vowel: the last letter');
});

test('Liquid text v2: drip order spreads over the word like the reference (I, then D, then U for LIQUID)', () => {
  const xs = [0, 1, 2, 3, 4, 5];
  const o = op2Liq2Order(xs);
  assert.deepEqual(o.slice(0, 3), [1, 5, 3]);
  assert.equal(new Set(o).size, 6);
  assert.deepEqual(op2Liq2Order([7]), [0]);
});
