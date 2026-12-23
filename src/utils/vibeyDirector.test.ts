import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { VIBEY_EFFECT_INFO, VIBEY_REF_EFFECTS, VIBEY_REF3_EFFECTS, VIBEY_RED_PASS_EFFECTS, vibeyEnergies, vibeyPartKey, vibeyPinTag } from './vibeyDirector';
import { buildVibeyPlan, vibeySegAt, vibeyV1Settings, vibeyWordAt, type VibeyEffect } from './vibeyV1Style';

function timed(text: string, starts: number[], end: number): LyricLine {
  const parts = text.split(' ');
  const words = parts.map((w, i) => ({ text: w, start: starts[i], end: i + 1 < parts.length ? starts[i + 1] : end }));
  return { id: `l${starts[0]}`, text, start: starts[0], end, words } as unknown as LyricLine;
}
const S = (patch: Record<string, unknown> = {}) => vibeyV1Settings({ vibeyV1: patch } as never);

/** A 3-minute-ish song: verses (long lines), a repeated chorus (short punchy lines), pauses between sections. */
function song(words: string[][]): LyricLine[] {
  const out: LyricLine[] = [];
  let t = 2;
  words.forEach((ws, i) => {
    const per = ws.length >= 7 ? 0.26 : 0.42;
    out.push(timed(ws.join(' '), ws.map((_, k) => t + k * per), t + ws.length * per + 0.5));
    t += ws.length * per + 0.6 + (i % 6 === 5 ? 3 : 0);
  });
  return out;
}
const VERSE = [
  'i was never cut out for prom queen at all',
  'do you think he will like me when i walk in',
  'if i get more pretty',
  "i'm no quick-curl barbie",
  'you should lower your expectations',
  'dishes breaking',
];
const CHORUS = ['all night', "i ain't gon stop until", 'police lights', "i'mma fight a man tonight", 'a man', 'all night'];
const SONG = song([...VERSE, ...CHORUS, ...VERSE.map((l) => l + ' again'), ...CHORUS, ...CHORUS].map((l) => l.split(' ')));
// the 3rd-video effects count with the 2nd-video ones in the mix slider
const REF = new Set<string>([...VIBEY_REF_EFFECTS, ...VIBEY_REF3_EFFECTS, ...VIBEY_RED_PASS_EFFECTS]);

test('automatic director: deterministic, never the same effect twice in a row, only enabled effects', () => {
  const s = S();
  const a = buildVibeyPlan(SONG, s, 300);
  const b = buildVibeyPlan(SONG, s, 300);
  assert.deepEqual(a, b, 'the same video plans the same way (preview = export)');
  for (let i = 1; i < a.segs.length; i++) assert.notEqual(a.segs[i].effect, a.segs[i - 1].effect, `line ${i}`);
  assert.ok(a.segs.every((g) => g.reason && g.reason.length > 0), 'every pick says why');
  // switch half the effects off: they are never used
  const off = { wSlam: 0, wCorner: 0, wBig: 0, wStack: 0, wSpell: 0 };
  const c = buildVibeyPlan(SONG, S(off), 300);
  for (const g of c.segs) assert.ok(!['slam', 'corner', 'big', 'stack', 'spell'].includes(g.effect), g.effect);
});

test('automatic director: balances vibey v1 and 2nd-video effects with the slider', () => {
  const share = (refMix: number) => {
    const p = buildVibeyPlan(SONG, S({ refMix }), 300);
    return p.segs.filter((g) => REF.has(g.effect)).length / p.segs.length;
  };
  const half = share(50);
  assert.ok(half >= 0.35 && half <= 0.65, `50 %: ${half}`);
  assert.equal(share(0), 0);
  assert.equal(share(100), 1);
  assert.ok(share(25) < half && half < share(75));
  // many effects get used in one song
  const used = new Set(buildVibeyPlan(SONG, S(), 300).segs.map((g) => g.effect));
  assert.ok(used.size >= 9, `${used.size} effects: ${[...used].join(',')}`);
});

test('automatic director: the order differs between songs and on Shuffle, but each stays stable', () => {
  const fx = (lines: LyricLine[], seed = 11) => buildVibeyPlan(lines, S({ seed }), 300).segs.map((g) => g.effect);
  const other = song([...CHORUS, ...VERSE, ...CHORUS].map((l) => (l + ' yeah').split(' ')));
  assert.notDeepEqual(fx(SONG).slice(0, 12), fx(other).slice(0, 12));
  assert.notDeepEqual(fx(SONG), fx(SONG, 9001), 'Shuffle (a new seed) re-rolls the mix');
  assert.deepEqual(fx(SONG, 9001), fx(SONG, 9001));
});

test('automatic director: long lines stay calm, punchy lines get the big hits', () => {
  const p = buildVibeyPlan(SONG, S({ maxWords: 12 }), 300);
  const intensity = new Map(VIBEY_EFFECT_INFO.map((e) => [e.id, e.intensity]));
  const longOnes = p.segs.filter((g) => g.words.length >= 7);
  assert.ok(longOnes.length > 3);
  for (const g of longOnes) assert.ok((intensity.get(g.effect) ?? 0) <= 2, `${g.words.length} words got ${g.effect}`);
  const short = p.segs.filter((g) => g.words.length <= 2);
  const avg = (gs: typeof short) => gs.reduce((a, g) => a + (intensity.get(g.effect) ?? 0), 0) / gs.length;
  assert.ok(avg(short) > avg(longOnes) + 0.5, `short ${avg(short)} vs long ${avg(longOnes)}`);
});

test('energy: short punchy and fast lines read higher than slow long ones; beats count when known', () => {
  const parts = [
    { n: 2, start: 0, end: 1, gapBefore: 3, gapAfter: 1, lastHold: 1, key: 'all night', words: ['ALL', 'NIGHT!'], starts: [0, 0.5] },
    { n: 9, start: 2, end: 8, gapBefore: 1, gapAfter: 1, lastHold: 0.5, key: 'a b c d e f g h i', words: 'a b c d e f g h i'.split(' '), starts: [2, 2.6, 3.2, 3.9, 4.5, 5.2, 5.9, 6.6, 7.3] },
  ];
  const e = vibeyEnergies(parts);
  assert.ok(e[0] > e[1]);
  const onBeat = vibeyEnergies(parts, [0, 0.5, 1, 1.5, 2, 2.5, 3]);
  assert.ok(onBeat[0] >= e[0]);
});

test('custom order: the sequence cycles, pins win, disabled effects are skipped', () => {
  const lines = SONG.slice(0, 12);
  const s = S({ director: 'custom', order: ['slam', 'fade', 'caps'] });
  const p = buildVibeyPlan(lines, s, 300);
  assert.deepEqual(p.segs.slice(0, 6).map((g) => g.effect), ['slam', 'fade', 'caps', 'slam', 'fade', 'caps']);
  // a pin on line 2 replaces that line only; the cycle carries on
  const key = vibeyPartKey(p.segs[1].words.map((w) => w.text));
  const pinned = buildVibeyPlan(lines, S({ director: 'custom', order: ['slam', 'fade', 'caps'], pins: [{ i: 1, t: vibeyPinTag(key), fx: 'stutter' }] }), 300);
  assert.deepEqual(pinned.segs.slice(0, 4).map((g) => g.effect), ['slam', 'stutter', 'fade', 'caps']);
  assert.ok(pinned.segs[1].pinned);
  // a pin whose line text changed is ignored; pins also work in Automatic
  const stale = buildVibeyPlan(lines, S({ director: 'custom', order: ['slam', 'fade'], pins: [{ i: 1, t: 'other words', fx: 'stutter' }] }), 300);
  assert.equal(stale.segs[1].effect, 'fade');
  const autoPin = buildVibeyPlan(lines, S({ pins: [{ i: 3, t: '', fx: 'corner' }] }), 300);
  assert.equal(autoPin.segs[3].effect, 'corner');
  // a disabled effect in the order is skipped
  const skip = buildVibeyPlan(lines, S({ director: 'custom', order: ['slam', 'fade', 'caps'], wFade: 0 }), 300);
  assert.ok(skip.segs.every((g) => g.effect !== 'fade'));
  // custom with no order = the automatic pick for each line
  assert.deepEqual(buildVibeyPlan(lines, S({ director: 'custom' }), 300).segs.map((g) => g.effect), buildVibeyPlan(lines, S(), 300).segs.map((g) => g.effect));
});

test('old saves: "one effect for every line" still forces it and opens in Custom', () => {
  const s = S({ only: 'stack' });
  assert.equal(s.director, 'custom');
  assert.ok(buildVibeyPlan(SONG, s, 300).segs.every((g) => g.effect === 'stack'));
  const d = S();
  assert.equal(d.director, 'auto');
  assert.equal(d.refMix, 50);
  // broken values are cleaned
  const bad = S({ director: 'zz', order: ['slam', 'nope', 3], pins: [{ i: -1, fx: 'big' }, { i: 2, fx: 'nope' }, { i: 1, t: 5, fx: 'big' }] });
  assert.equal(bad.director, 'auto');
  assert.deepEqual(bad.order, ['slam']);
  assert.deepEqual(bad.pins, [{ i: 1, t: '', fx: 'big' }]);
});

test('letter stutter: steps through runs of the held word with a colour swap on each, then fades out', () => {
  const lines = [timed('a man', [1, 1.4], 4.5), timed('next line here', [7, 7.3, 7.6], 8.5)];
  const p = buildVibeyPlan(lines, S({ director: 'custom', only: 'stutter', intro: false }), 10);
  const g = p.segs[0];
  assert.ok(g.stutter && g.stutter.length >= 4, JSON.stringify(g.stutter));
  for (let i = 1; i < g.stutter!.length; i++) {
    const a = g.stutter![i - 1];
    const b = g.stutter![i];
    assert.ok(b.t > a.t);
    assert.ok(a.a !== b.a || a.b !== b.b, 'never the same run twice in a row');
  }
  for (const st of g.stutter!) assert.ok(st.a >= 0 && st.b <= 3 && st.b > st.a);
  assert.ok(g.fadeFrom !== undefined && g.fadeFrom < g.until);
  for (const st of g.stutter!) assert.ok(p.steps.includes(st.t), 'the colours swap on each step');
  // on the beats when they are known
  const beats = Array.from({ length: 40 }, (_, i) => i * 0.5);
  const pb = buildVibeyPlan(lines, S({ director: 'custom', only: 'stutter', intro: false }), 10, beats);
  for (const st of pb.segs[0].stutter!) assert.ok(beats.some((b) => Math.abs(b - st.t) < 1e-9));
  // the word on screen is still the held word
  assert.equal(vibeyWordAt(g, 3), 1);
  assert.equal(vibeySegAt(p, 3), 0);
});

test('caps build flashes its strongest word, not a tiny one', () => {
  const p = buildVibeyPlan([timed("i'mma fight a man tonight", [1, 1.3, 1.8, 2, 2.3], 3)], S({ director: 'custom', only: 'caps' }), 5);
  const g = p.segs[0];
  assert.ok(g.flash !== undefined && g.words[g.flash].text.length >= 3);
});

test('every effect has a label, a family and a weight setting', () => {
  const d = S() as unknown as Record<string, unknown>;
  for (const e of VIBEY_EFFECT_INFO) {
    assert.equal(typeof d[e.weightKey], 'number', e.weightKey);
    assert.ok(e.label && e.hint);
  }
  const all: VibeyEffect[] = VIBEY_EFFECT_INFO.map((e) => e.id);
  assert.equal(new Set(all).size, 24);
});
