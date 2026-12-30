/**
 * Beat tracker (beatTrack.ts) and the 'Smart' auto invert (smartInvert.ts, ourplaylist v2).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { beatFMeasure, trackBeats } from './beatTrack';
import { SMART_FALLBACK_BEAT_SEC, fallbackBeatGrid, smartBeatFlips, sungWindows } from './smartInvert';
import { buildOp2Plan, op2MirrorCount, op2ToneAt, ourplaylist2Settings } from './ourplaylist2Style';
import { styleNeedsBeats } from './beatStore';

function rnd(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}
/** A 22 050 Hz test signal: kick-like clicks on the beat (with timing jitter), optional offbeat hats, hum and noise. */
function clickTrack(bpm: number, dur: number, jitter: number, seed: number, hats: boolean) {
  const sr = 22050;
  const r = rnd(seed);
  const x = new Float32Array(sr * dur);
  const ref: number[] = [];
  const p = 60 / bpm;
  for (let t = 0.5 + r() * 0.3; t < dur - 0.2; t += p) {
    const tj = t + (r() * 2 - 1) * jitter;
    ref.push(tj);
    const i0 = Math.round(tj * sr);
    for (let k = 0; k < sr * 0.05 && i0 + k < x.length; k++) x[i0 + k] += 0.9 * Math.exp(-k / (sr * 0.008)) * (Math.sin((2 * Math.PI * (hats ? 60 : 1500) * k) / sr) + 0.5 * (r() * 2 - 1));
    if (hats) {
      const h = Math.round((tj + p / 2) * sr);
      for (let k = 0; k < sr * 0.02 && h + k < x.length; k++) x[h + k] += 0.25 * Math.exp(-k / (sr * 0.004)) * (r() * 2 - 1);
    }
  }
  for (let i = 0; i < x.length; i++) x[i] += 0.02 * (r() * 2 - 1) + 0.05 * Math.sin((2 * Math.PI * 220 * i) / sr);
  return { x, ref, sr };
}

test('beat tracker: click tracks at 90 / 120 / 150 BPM with up to 20 ms jitter (with and without offbeat hats): F >= 0.95 at +-50 ms, tempo within 2 %', () => {
  const rows: string[] = [];
  for (const hats of [false, true]) {
    for (const bpm of [90, 120, 150]) {
      for (const jitter of [0.01, 0.02]) {
        const { x, ref, sr } = clickTrack(bpm, 30, jitter, bpm * 7 + Math.round(jitter * 1000) + (hats ? 1 : 0), hats);
        const r = trackBeats(x, sr);
        const f = beatFMeasure(r.beats, ref, 0.05);
        rows.push(`${hats ? 'drums' : 'clicks'} ${bpm} +-${jitter * 1000}ms: ${r.bpm.toFixed(1)} BPM F ${f.f.toFixed(3)}`);
        assert.ok(f.f >= 0.95, rows[rows.length - 1]);
        assert.ok(Math.abs(r.bpm - bpm) / bpm < 0.02, rows[rows.length - 1]);
        for (let i = 1; i < r.beats.length; i++) assert.ok(r.beats[i] > r.beats[i - 1], 'sorted');
      }
    }
  }
});

test('beat tracker: deterministic, silence gives no beats, short input is safe', () => {
  const { x, sr } = clickTrack(120, 12, 0.005, 3, true);
  assert.deepEqual(trackBeats(x, sr), trackBeats(x.slice(), sr));
  assert.deepEqual(trackBeats(new Float32Array(22050 * 5), 22050).beats.length <= 1, true);
  assert.deepEqual(trackBeats(new Float32Array(100), 22050).beats, []);
  // 44.1 kHz input is resampled
  const up = new Float32Array(x.length * 2);
  for (let i = 0; i < up.length; i++) up[i] = x[i >> 1];
  const a = trackBeats(up, 44100);
  assert.ok(Math.abs(a.bpm - 120) < 2.4, `${a.bpm}`);
});

test('beatFMeasure', () => {
  assert.equal(beatFMeasure([1, 2, 3], [1.01, 2.04, 3.2]).f, 2 / 3);
  assert.equal(beatFMeasure([], [1]).f, 0);
  assert.equal(beatFMeasure([1, 1.01], [1]).precision, 0.5, 'a reference beat matches once');
});

// ---- Smart auto invert --------------------------------------------------------------------------

const mk = (id: string, text: string, t0: number, step: number): LyricLine => {
  const ws = text.split(' ');
  return { id, text, start: t0, end: t0 + ws.length * step, words: ws.map((w, k) => ({ text: w, start: t0 + k * step, end: t0 + (k + 1) * step - 0.02 })) } as LyricLine;
};
// 8 s intro, two lines, a 10 s instrumental gap, two lines, a 6 s outro
const SONG = [mk('a', 'we were young', 8, 0.4), mk('b', 'cannibal criminal', 9.6, 0.5), mk('c', 'hold me closer', 21, 0.4), mk('d', 'never stop', 22.5, 0.5)];
const DUR = 30;
const BEATS = Array.from({ length: 60 }, (_, i) => 0.25 + i * 0.5); // 120 BPM

test('Smart: steps while lyrics are sung, beats in the intro / gap / outro, never a beat invert while a line is sung', () => {
  const s = ourplaylist2Settings({ ourplaylist2: { v: 14, invertMode: 'smart' } } as never);
  assert.equal(s.flipOnWords, true);
  const plan = buildOp2Plan(SONG, s, DUR, undefined, BEATS);
  const steps = plan.lines.flatMap((l) => l.steps.map((x) => x.t));
  const beatFlips = plan.flips.filter((f) => !steps.some((x) => Math.abs(x - f) < 1e-9));
  for (const x of steps) assert.ok(plan.flips.some((f) => Math.abs(f - x) < 1e-9), 'every step inverts');
  const windows = sungWindows(plan.lines.map((l) => ({ start: l.start, sungEnd: Math.max(l.doneAt, ...l.wordTimes.map((w) => w.sungEnd)) })));
  for (const f of beatFlips) {
    assert.ok(BEATS.some((b) => Math.abs(b - f) < 1e-9), `beat flip ${f} is on a beat`);
    assert.ok(!windows.some(([a, b]) => f >= a && f < b), `no beat invert while lyrics are sung (${f})`);
  }
  assert.ok(beatFlips.some((f) => f < 8), 'beats invert in the intro');
  assert.ok(beatFlips.some((f) => f > 13 && f < 20), 'beats resume in the instrumental gap');
  assert.ok(beatFlips.some((f) => f > 25), 'and in the outro');
  // every beat in the intro inverts (1 beat per invert)
  assert.equal(beatFlips.filter((f) => f < 7.9).length, BEATS.filter((b) => b < 7.9).length);
  // the colours really change on each beat in the gap, and the symbol mirrors at the same moments
  assert.deepEqual(plan.mirrors, plan.flips);
  for (const f of beatFlips.filter((x) => x > 13 && x < 20)) {
    assert.notEqual(op2ToneAt(plan, f - 0.01, s.startDark), op2ToneAt(plan, f + 0.01, s.startDark));
    assert.equal(op2MirrorCount(plan, f + 0.001) - op2MirrorCount(plan, f - 0.001), 1);
  }
  // at 30 fps no frame takes two toggles
  for (let k = 1; k < DUR * 30; k++) assert.ok(op2MirrorCount(plan, k / 30) - op2MirrorCount(plan, (k - 1) / 30) <= 1);
  // while a line is on screen and being sung no flip lands between its steps except on a step
  for (const l of plan.lines) for (const f of plan.flips) if (f > l.start && f < l.doneAt) assert.ok(l.steps.some((x) => Math.abs(x.t - f) < 1e-9), `only steps while "${l.words.join(' ')}" is sung`);
});

test('Smart: beat offset, beats per invert, fallback grid when there are no beats, deterministic (preview = export)', () => {
  const S = (o: Record<string, unknown>) => ourplaylist2Settings({ ourplaylist2: { v: 14, invertMode: 'smart', ...o } } as never);
  const intro = (o: Record<string, unknown>, beats: number[] | null = BEATS) => buildOp2Plan(SONG, S(o), DUR, undefined, beats).flips.filter((f) => f < 7.5);
  const base = intro({});
  const shifted = intro({ beatOffsetMs: 40 });
  assert.equal(shifted.length, base.length);
  shifted.forEach((f, i) => assert.ok(Math.abs(f - base[i] - 0.04) < 1e-9, 'every beat 40 ms later'));
  assert.equal(S({ beatOffsetMs: 500 }).beatOffsetMs, 100, 'offset capped at +-100 ms');
  assert.equal(intro({ beatsPerInvert: 2 }).length, Math.ceil(base.length / 2));
  assert.equal(intro({ beatsPerInvert: 4 }).length, Math.ceil(base.length / 4));
  assert.equal(S({ beatsPerInvert: 3 }).beatsPerInvert, 1, 'only 1 / 2 / 4');
  const grid = intro({}, null);
  assert.deepEqual(grid, fallbackBeatGrid(7.5).filter((t) => t < 7.5), 'no beats: the fixed 0.55 s grid');
  assert.equal(grid[1] - grid[0], SMART_FALLBACK_BEAT_SEC);
  assert.deepEqual(buildOp2Plan(SONG, S({}), DUR, undefined, BEATS.slice()).flips, buildOp2Plan(SONG, S({}), DUR, undefined, BEATS).flips);
  // Every step / Per screen: no beat flips at all in the gaps
  const step = buildOp2Plan(SONG, S({ invertMode: 'step' }), DUR, undefined, BEATS);
  assert.ok(!step.flips.some((f) => f < 7.9 || (f > 13 && f < 20)));
  assert.equal(S({ v: 15, invertMode: 'screen' }).flipOnWords, false);
  // old saves: the word-swap switch maps onto the mode
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 13, flipOnWords: true } } as never).invertMode, 'step');
  // v15: a save that inverted once per screen moves to Smart (the new default); Per screen can be picked again at v15
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 13 } } as never).invertMode, 'smart');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 15, invertMode: 'screen', flipOnWords: false } } as never).invertMode, 'screen');
});

test('smartBeatFlips: drops beats near a step and inside sung stretches; merges short pauses; beats only when Smart is on', () => {
  const w = sungWindows([{ start: 2, sungEnd: 3 }, { start: 3.8, sungEnd: 5 }, { start: 9, sungEnd: 10 }]);
  assert.deepEqual(w, [[2, 5.6], [9, 10.6]]);
  const f = smartBeatFlips(w, { beats: [1, 1.5, 3, 6, 6.5, 7, 9.5, 11], durationSec: 12, stepFlips: [6.95] });
  assert.deepEqual(f, [1, 1.5, 6, 6.5, 11]);
  assert.equal(styleNeedsBeats({ animationStyle: 'ourplaylist-v2', ourplaylist2: { invertMode: 'smart' } } as never), true);
  assert.equal(styleNeedsBeats({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 15, invertMode: 'step' } } as never), false);
  assert.equal(styleNeedsBeats({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 15, invertMode: 'screen', flipOnWords: false } } as never), false);
  // v15: read from the resolved settings - the default and migrated old saves (no 'invertMode' in them) are Smart
  assert.equal(styleNeedsBeats({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 15 } } as never), true);
  assert.equal(styleNeedsBeats({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 14, invertMode: 'screen', flipOnWords: false } } as never), true);
  // 2026-12-30 Instrumental beat invert: the styles with an auto invert mark the song's beats for the
  // gaps (kinetic-flip on by default; switched off, or a style without an auto invert, needs none)
  assert.equal(styleNeedsBeats({ animationStyle: 'kinetic-flip' } as never), true);
  assert.equal(styleNeedsBeats({ animationStyle: 'kinetic-flip', beatInvert: { enabled: false } } as never), false);
  for (const id of ['editorial', 'riri-v4', 'boxed-narrow', 'natlusmd-v1', 'evxlyrics-v1', 'ilham-v5', 'sir-erok-v2', 'ezret-v1']) {
    assert.equal(styleNeedsBeats({ animationStyle: id } as never), true, `${id} marks the beats for its instrumental gaps`);
    assert.equal(styleNeedsBeats({ animationStyle: id, beatInvert: { enabled: false } } as never), false, `${id}: off needs none`);
  }
  assert.equal(styleNeedsBeats({ animationStyle: 'riri-v1' } as never), false, 'a style without an auto invert needs no beats');
  assert.equal(styleNeedsBeats({ animationStyle: 'ilham-v3' } as never), false);
});
